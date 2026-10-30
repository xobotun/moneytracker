import { computed, type ComputedRef } from 'vue'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Tag, Transaction } from '@/db/types'
import { formatShortDate } from '@/format/date'
import type { RateTable } from '@/money/rates'
import type { Converted } from '@/money/totals'
import { useAccountsStore } from '@/stores/accounts'
import { useTagsStore } from '@/stores/tags'
import { effectiveLook, type TagLook } from '@/tags/look'
import { pathLabel, tagPath } from '@/tags/tree'
import { toBase } from '@/transactions/dayTotals'
import {
  categorySummary,
  liveTag,
  type AmountCell,
  type RowContext,
  type TransactionKind,
} from '@/transactions/rowModel'

// What the rows of the Transactions list share.

/** What a row looks tags and accounts up in: the loaded stores' maps, built once for every row. */
export function useRowContext(viewAccountId: () => ShortId | null): ComputedRef<RowContext> {
  const tags = useTagsStore()
  const accounts = useAccountsStore()
  return computed(() => ({
    tagsById: tags.byId,
    accountsById: accounts.byId,
    viewAccountId: viewAccountId(),
  }))
}

/** The colour of a row's amounts (design §4): an expense in normal text, an income green, a transfer in normal text too (its ⇄ icon marks it). */
export const KIND_COLOUR: Record<TransactionKind, string | undefined> = {
  expense: undefined,
  income: 'text-green-600 dark:text-green-400',
  transfer: undefined,
}

/** Secondary text: the time, line 2, the "+2" of a split, a missing rate. */
export const MUTED = 'text-gray-500 dark:text-gray-400'

/**
 * The block of future transactions (the Later bar and the days after today) sits on the
 * background the app shows on hover (the secondary outlined button's, which the bar itself
 * uses on hover); in dark mode that is a see-through white, so the sticky day headers inside
 * it lay the same colour over the card's, to stay opaque and still match.
 */
export const FUTURE_BG = 'bg-(--p-button-outlined-secondary-hover-background)'
export const FUTURE_HEADER_BG =
  '[background-image:linear-gradient(var(--p-button-outlined-secondary-hover-background),var(--p-button-outlined-secondary-hover-background))]'

/** The rule above a row: every row but the day's first, and but one that continues the row above (the neighbour rule). */
export function ruleAbove(above: unknown, continuation: boolean): string | undefined {
  return above !== null && !continuation
    ? 'border-t border-gray-100 dark:border-gray-800'
    : undefined
}

export interface RowChip extends TagLook {
  key: string
  /** The tag's own name. */
  label: string
  /** The path above it ("Food › Groceries" → "Food"); undefined for a top-level tag. */
  parents: string | undefined
  /** The full path, for hover. */
  title: string
  srPrefix: string
  /** The focused part's amount ("Clothing €60"). */
  part: MoneyAmount | null
  /** How many other category parts there are ("+2"). */
  extra: number
}

function chipOf(tag: Tag, role: string, byId: ReadonlyMap<ShortId, Tag>): RowChip {
  const path = tagPath(tag, byId)
  return {
    key: `${role}:${tag.id}`,
    label: tag.name,
    parents: path.length > 1 ? pathLabel(path.slice(0, -1)) : undefined,
    title: pathLabel(path),
    srPrefix: `${role}: `,
    ...effectiveLook(tag, byId),
    part: null,
    extra: 0,
  }
}

/** Line 3 of a row: the category (largest part, or the focused one with its amount), the journey, the plain tags; deleted tags left out, merged ones resolved. */
export function rowChips(
  t: Transaction,
  focus: ReadonlySet<ShortId> | null,
  byId: ReadonlyMap<ShortId, Tag>,
): RowChip[] {
  const result: RowChip[] = []
  const summary = categorySummary(t, focus)
  const category = summary === null ? undefined : liveTag(summary.categoryId, byId)
  if (summary && category) {
    result.push({ ...chipOf(category, 'category', byId), part: summary.part, extra: summary.extra })
  }
  const journey = liveTag(t.journey_id, byId)
  if (journey) result.push(chipOf(journey, 'journey', byId))
  const seen = new Set<ShortId>()
  for (const id of t.tags) {
    const tag = liveTag(id, byId)
    if (!tag || seen.has(tag.id)) continue
    seen.add(tag.id)
    result.push(chipOf(tag, 'tag', byId))
  }
  return result
}

export interface Approx {
  amount: Converted
  title: string
  /** Read after the amount by screen readers: " at the 26 Oct rate". */
  spoken: string
}

/** The ≈ base amount of a cell, with the date of the rate it used; null when the rate is missing. */
export function approxOf(
  cell: AmountCell,
  base: string,
  day: string,
  table: RateTable,
  today: string,
): Approx | null {
  const value = toBase(cell.amount, base, table)
  const source = table.source(cell.amount.currency, base)
  if (value === null || source === null) return null
  const date = formatShortDate(source.date, today)
  const fallback = source.date === day ? '' : ` (newest before ${formatShortDate(day, today)})`
  return {
    amount: { value, currency: base },
    title: `at the rate of ${date}${fallback}`,
    spoken: ` at the ${date} rate${fallback}`,
  }
}
