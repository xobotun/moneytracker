import { nextTick } from 'vue'
import {
  anchorOffset,
  firstRowBelow,
  listShowsFrom,
  restoreAnchor,
  type HeldRow,
} from './scrollAnchor'

// Holding a row of the Transactions list where it is on screen while the rows around it change
// (a density switch, newer days loaded above, a refresh after a write, the Filter panel's closing).
// Split out of TransactionsView.vue (MTKR-168); the view keeps when to hold, this is how.

/**
 * What the holds need of the page: its pinned area (title, toolbar, chips) and the list of days.
 * Read when used, since both are template refs that come after the first render.
 */
export interface ScrollHoldTargets {
  pinned: () => HTMLElement | null
  daysList: () => HTMLElement | null
}

export function useScrollHold({ pinned, daysList }: ScrollHoldTargets) {
  /** The row `find` picks against where the list comes into view (`listShowsFrom`). Null with no rows. */
  function rowInView(
    find: (list: HTMLElement, y: number) => HTMLElement | null,
  ): HTMLElement | null {
    const area = pinned()
    const list = daysList()
    return area && list ? find(list, listShowsFrom(area, list)) : null
  }

  /** The row the reader sees first: the first to start in view. Null with no rows. */
  function firstRowInView(): HTMLElement | null {
    return rowInView(firstRowBelow)
  }

  /**
   * The row the reader sees first — passing over `skip`, a row being saved — and how far below the
   * scroller's top it lies. Null with no rows.
   */
  function topRow(skip: string | null = null): HeldRow | null {
    const main = pinned()?.closest('main')
    const row = rowInView((list, y) => firstRowBelow(list, y, skip))
    const id = row?.dataset.id
    return main && row && id ? { id, offset: anchorOffset(main, row) } : null
  }

  /**
   * Puts the row back where it was on screen once the rows have re-rendered —
   * also when a switch and the Filter panel's closing land in one render (on the
   * PC a click on the toolbar's switch closes the open panel). A row no longer
   * listed is let go.
   */
  async function holdRow({ id, offset }: HeldRow) {
    await nextTick()
    const main = pinned()?.closest('main')
    const row = daysList()?.querySelector(`li[data-id="${id}"]`)
    if (main && row) restoreAnchor(main, row, offset)
  }

  /** The section of `day`; null with none. */
  function sectionOf(day: string | undefined): HTMLElement | null {
    return day === undefined
      ? null
      : (daysList()?.querySelector<HTMLElement>(`section[data-day="${day}"]`) ?? null)
  }

  /** The ids of the rows in the list, as it is drawn now. */
  function rowIdsShown(): Set<string> {
    const ids = new Set<string>()
    for (const row of daysList()?.querySelectorAll<HTMLElement>('li[data-id]') ?? []) {
      if (row.dataset.id) ids.add(row.dataset.id)
    }
    return ids
  }

  /** The id of the row listed before row `id`: null for the first, undefined when `id` is not listed. */
  function previousRowId(id: string): string | null | undefined {
    const rows = [...(daysList()?.querySelectorAll<HTMLElement>('li[data-id]') ?? [])]
    const at = rows.findIndex((r) => r.dataset.id === id)
    return at < 0 ? undefined : (rows[at - 1]?.dataset.id ?? null)
  }

  /** Whether the row read first before a save, if it was the one saved, is listed after the same row as before. */
  function stayedInPlace(edited: (HeldRow & { prev: string | null | undefined }) | null): boolean {
    return edited !== null && previousRowId(edited.id) === edited.prev
  }

  return {
    rowInView,
    firstRowInView,
    topRow,
    holdRow,
    sectionOf,
    rowIdsShown,
    previousRowId,
    stayedInPlace,
  }
}

/**
 * Saves a per-device choice optimistically while something on screen is held in place. The choice
 * shows at once (`save` is already called) and `hold` runs before the save settles; a save that
 * fails puts the choice back, `hold` runs again, and then `onError` gets the error. Nothing is
 * held for the message itself: it is `onError`'s to show.
 */
export async function saveHeld(
  save: Promise<void>,
  hold: () => Promise<void>,
  onError: (e: Error) => void,
): Promise<void> {
  const failed = save.then(
    () => null,
    (e: unknown) => e as Error,
  )
  await hold()
  const error = await failed
  if (!error) return
  await hold()
  onError(error)
}
