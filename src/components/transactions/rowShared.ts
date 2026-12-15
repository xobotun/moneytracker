import { computed, onBeforeUnmount, watch, type ComputedRef, type Ref } from 'vue'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Tag, Transaction } from '@/db/types'
import { useDayRates } from '@/views/useDayRates'
import { useToday } from '@/composables/useToday'
import { deviceZone as readDeviceZone, formatShortDate } from '@/format/date'
import type { RateTable } from '@/money/rates'
import type { Converted } from '@/money/totals'
import { useAccountsStore } from '@/stores/accounts'
import { useMoneySettingsStore } from '@/stores/moneySettings'
import { useTagsStore } from '@/stores/tags'
import { effectiveLook, type TagLook } from '@/tags/look'
import { pathLabel, tagPath } from '@/tags/tree'
import { shownTime } from '@/transactions/dateOnly'
import { toBase } from '@/transactions/dayTotals'
import {
  categorySummary,
  liveTag,
  happenedOn,
  rowText,
  transactionKind,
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

/**
 * A row is one target that opens it (design §4, CLAUDE.md UI rules): its own Button, the row's
 * first child and filling it, gives the hover, the focus ring and Enter. `absolute!`: PrimeVue's
 * own `position: relative` beats a plain utility. No z-index: the content (`ROW_CONTENT_CLASS`)
 * lies above it and keeps its pointer events, so the hover titles and Hide amounts' button
 * inside still work; the row (`group`) shows the Button's hover wherever the pointer is in it.
 */
export const ROW_BUTTON_CLASS = [
  'absolute! inset-0',
  'group-hover:bg-(--p-button-text-secondary-hover-background)!',
  'group-active:bg-(--p-button-text-secondary-active-background)!',
]
/** A row's content, above its Button. */
export const ROW_CONTENT_CLASS = 'relative z-[1]'

/** What a row is called: its full title, whatever the neighbour rule shows ("Rewe"), else its kind. */
export function rowTitle(t: Transaction, ctx: RowContext): string {
  return rowText(t, ctx).title || transactionKind(t)
}

/** What a row's Button is called: "Edit Rewe, 14:30"; a row with a date only, "Edit Rewe". */
export function editLabel(t: Transaction, ctx: RowContext): string {
  const time = shownTime(t)
  return `Edit ${rowTitle(t, ctx)}${time === '' ? '' : `, ${time}`}`
}

/**
 * What of a row is a guess rather than what Pavel typed or the bank states (an import's review,
 * import design §10): `title`, line 1; `category`, the category chip. Each is where the guess came
 * from ("from 4 earlier Lidl lines"), the part's hover; null when that part is no guess.
 */
export interface RowGuessed {
  title: string | null
  category: string | null
}

/** An action a row offers beside its own: inside the row from `md` up, behind a ⋯ menu on a phone. */
export interface RowAction {
  key: string
  label: string
  /** A shorter label for the in-row Button from `md` up, where the actions track is narrow; `label` stays the ⋯ menu's and the Button's title. */
  short?: string
  /** A PrimeIcons class ("pi pi-pencil"). */
  icon: string
  /** Names the target ("Rewe, 14:30: Leave out"). */
  ariaLabel: string
  run: () => void
}

/**
 * What a row needs outside the Transactions list: today, now, the device zone, and rate tables
 * kept for the days of `rows` (the same pairs the list asks for). A day after today converts at
 * today's rates: a day to come has no rates yet, and resolving one would store (and sync) an
 * applied rate dated in the future.
 */
export function useRowSupport(rows: () => readonly Transaction[]): {
  today: Readonly<Ref<string>>
  now: Readonly<Ref<Date>>
  deviceZone: string
  tableFor: (day: string) => RateTable
} {
  const { today, now } = useToday()
  const money = useMoneySettingsStore()
  const rates = useDayRates()
  const rateDay = (day: string) => (day > today.value ? today.value : day)
  const tableFor = (day: string) => rates.tableFor(rateDay(day))
  let shownOn = today.value
  watch(
    [rows, () => money.baseCurrency, today],
    () => {
      // A new device day starts a new visit to every day shown (RATES-08.12).
      const newDay = shownOn !== today.value
      shownOn = today.value
      const base = money.baseCurrency
      const byDay = new Map<string, Map<string, readonly [string, string]>>()
      for (const t of rows()) {
        for (const currency of [t.amount__from.currency, t.amount__to.currency]) {
          if (currency === base) continue
          const day = rateDay(happenedOn(t))
          const pairs = byDay.get(day) ?? new Map<string, readonly [string, string]>()
          pairs.set(currency, [currency, base])
          byDay.set(day, pairs)
        }
      }
      rates.show(
        new Map([...byDay].map(([day, pairs]) => [day, [...pairs.values()]])),
        { newDay },
      )
    },
    { immediate: true },
  )
  // Read once for every row, like today: a row names its zone when it is another.
  return { today, now, deviceZone: readDeviceZone(), tableFor }
}

/**
 * A click on a row (its handler's `currentTarget`) opens it — unless it pressed a button of the
 * content (Hide amounts' reveal), or ended a drag that selected text in the row (an amount to
 * copy).
 */
export function opensRow(event: MouseEvent): boolean {
  const { target, currentTarget: row } = event
  const button = target instanceof Element ? target.closest('button') : null
  if (button !== null && !button.hasAttribute('data-row-button')) return false
  const selection = document.getSelection()
  const selecting =
    selection !== null &&
    !selection.isCollapsed &&
    row instanceof Node &&
    (row.contains(selection.anchorNode) || row.contains(selection.focusNode))
  return !selecting
}

/** A mouse click waits this long for a second click (TXLIST-17.6). */
export const DOUBLE_CLICK_WAIT_MS = 250

/**
 * The row's click handler (TXLIST-17.6). `opens` says whether a click may open the row at all
 * (`opensRow` and more), `open` opens it. A double-click that selects a word has no selection yet
 * at its first click, so a mouse click waits for a possible second click (which cancels it) and
 * looks at the selection once more; keys (detail 0), a tap and a pen open at once.
 */
export function useRowOpen(opens: (event: MouseEvent) => boolean, open: () => void) {
  let pending: ReturnType<typeof setTimeout> | undefined
  const cancel = () => {
    clearTimeout(pending)
    pending = undefined
  }
  onBeforeUnmount(cancel)
  return (event: MouseEvent) => {
    // The second (or later) click of a double-click selects a word and opens nothing.
    if (event.detail > 1) return cancel()
    if (!opens(event)) return
    cancel()
    const { pointerType } = event as PointerEvent
    if (event.detail === 0 || pointerType === 'touch' || pointerType === 'pen') return open()
    const row = event.currentTarget instanceof Node ? event.currentTarget : null
    pending = setTimeout(() => {
      pending = undefined
      const selection = document.getSelection()
      if (selection !== null && !selection.isCollapsed && row?.contains(selection.anchorNode)) return
      open()
    }, DOUBLE_CLICK_WAIT_MS)
  }
}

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

/** A tag's chip in a row, in the role it plays there ('category', 'journey', 'tag'); also a correction's category. */
export function chipOf(tag: Tag, role: string, byId: ReadonlyMap<ShortId, Tag>): RowChip {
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
  const summary = categorySummary(t, focus, byId)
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
