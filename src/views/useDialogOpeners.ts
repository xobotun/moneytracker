import { computed, nextTick, onBeforeUnmount, onMounted, watch, type ComputedRef } from 'vue'
import {
  onBeforeRouteLeave,
  onBeforeRouteUpdate,
  useRoute,
  useRouter,
  type LocationQuery,
} from 'vue-router'
import { dialogOpen, isLetterKey, isTyping } from '@/components/shortcuts'
import type { UUID } from '@/db/uuid'
import {
  DIALOG_PARAMS,
  dialogQuery,
  dialogTargetFromQuery,
  type UrlDialogTarget,
} from '@/transactions/dialogUrl'
import type { TransactionKind } from '@/transactions/rowModel'

/** What the page's dialog component exposes to its route guards. */
export interface GuardedDialog {
  hasChanges: boolean
  askDiscard(): void
}

/**
 * What opened the dialog, for the focus to go back to once it closes: a button (Add, the
 * floating button, whatever had the focus when N was pressed), or a row by its id — a save may
 * draw the row anew elsewhere, so its Button is looked up then.
 */
export type Opener = HTMLElement | { row: UUID }

const NEW_EXPENSE: UrlDialogTarget = { mode: 'new', kind: 'expense' }

/**
 * The transaction dialog on the Transactions page, kept in the URL (design §4): its openers
 * (UX17), its closing, the focus back to its opener, and the guards on leaving it.
 *
 * `?new=<kind>` / `?edit=<id>` open it; the list's other parameters stay. An opener pushes an
 * entry, so the phone's Back closes the dialog; the dialog's own closing takes that entry back,
 * or, for a deep link (a reload, the home-screen shortcut: nothing of ours to go back to),
 * replaces the URL without the dialog's parameters, so it never leaves the app.
 */
export function useDialogOpeners(page: {
  /** The dialog component, for the route guards; null until mounted. */
  dialog: () => GuardedDialog | null
  /** The list, where a row's Button is looked up. */
  list: () => HTMLElement | null
  /** The page's scroller (the layout's <main>). */
  scroller: () => HTMLElement | null
  /** Whether the Filter panel is open: N waits for it to close. */
  panelOpen: () => boolean
  /** Whether the N key opens a new expense: only on the Transactions page (TXLIST-17.9). Default true. */
  newKey?: boolean
  /** The re-read after the latest write: a row's focus waits for it. */
  rewritten: () => Promise<void>
}): {
  dialogTarget: ComputedRef<UrlDialogTarget | null>
  openDialog(target: UrlDialogTarget, from?: Opener | null): Promise<void>
  /** Add, the floating button: a new expense; the focus comes back to `from`. */
  openNew(from: EventTarget | null): Promise<void>
  /** A row, clicked or pressed: edit it; the focus comes back to the row. */
  openRow(id: UUID): Promise<void>
  /** The dialog is done (✕, Cancel, Save, Delete, Discard): no entry of its own is left behind. */
  closeDialog(): void
  /** A kind switch in a new dialog rewrites `new=`, with no history entry. In a saved one the kind is only news. */
  onDialogKind(kind: TransactionKind): void
} {
  const route = useRoute()
  const router = useRouter()
  const dialogTarget = computed(() => dialogTargetFromQuery(route.query))
  /** The URL's query without the dialog's parameters. */
  const listQuery = () =>
    Object.fromEntries(
      Object.entries(route.query).filter(
        ([key]) => !(DIALOG_PARAMS as readonly string[]).includes(key),
      ),
    )

  /** Whether this page pushed the history entry the dialog is open on. */
  let pushedDialogEntry = false
  /** Whether a close is under way: its navigation has been asked for and has not landed yet. */
  let closing = false
  watch(dialogTarget, (now) => {
    if (now === null) {
      pushedDialogEntry = false
      closing = false
    }
  })

  // --- Opening, and the focus back --------------------------------------------------------------

  let opener: Opener | null = null

  /** The element `from` stands for now, while it is on the page. */
  function openerElement(from: Opener): HTMLElement | null {
    const el =
      from instanceof HTMLElement
        ? from
        : (page.list()?.querySelector<HTMLElement>(`li[data-id="${from.row}"] [data-row-button]`) ??
          null)
    return el?.isConnected ? el : null
  }

  /**
   * Opens the dialog for `target` on a new history entry; the focus goes back to `from` on close.
   * Meanwhile the page's scroller holds the focus: PrimeVue's Dialog gives the focus back to what
   * had it when it opened, without `preventScroll`, and focusing a row the save moved, or one the
   * list scrolled away from, would scroll the list to it. The scroller itself never scrolls for it.
   */
  async function openDialog(target: UrlDialogTarget, from: Opener | null = null) {
    opener = from
    page.scroller()?.focus({ preventScroll: true })
    pushedDialogEntry = true
    const failure = await router.push({ query: { ...listQuery(), ...dialogQuery(target) } })
    if (!failure) return
    pushedDialogEntry = false
    opener = null
    if (from !== null) openerElement(from)?.focus({ preventScroll: true })
  }

  /**
   * Once the dialog has closed, the focus goes back to its opener — after PrimeVue's own return
   * (to the scroller, see `openDialog`), and after the re-read a save brings. With the opener
   * gone (the row deleted), the page's scroller keeps it. Without scrolling: the list keeps its
   * place.
   */
  watch(
    dialogTarget,
    async (now, was) => {
      const from = opener
      if (now !== null || was === null || from === null) return
      await page.rewritten()
      await nextTick()
      if (dialogTarget.value !== null) return
      opener = null
      const back = openerElement(from) ?? page.scroller()
      back?.focus({ preventScroll: true })
    },
    { flush: 'post' },
  )

  function openNew(from: EventTarget | null) {
    return openDialog(
      NEW_EXPENSE,
      from instanceof HTMLElement && from !== document.body ? from : null,
    )
  }
  function openRow(id: UUID) {
    return openDialog({ mode: 'edit', id }, { row: id })
  }

  /**
   * N opens a new expense (UX17), on the Transactions page only (TXLIST-17.9): with no modifier, nothing editable focused, and nothing open
   * over the list — the dialog, the Filter panel, any other dialog, or an open menu or list that
   * has the focus. The letter N on a Latin layout; on another (Cyrillic), the key where N is.
   */
  function onKeydown(event: KeyboardEvent) {
    if (page.newKey === false || !isLetterKey(event, 'n') || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.shiftKey || event.repeat || event.isComposing || event.defaultPrevented) return
    if (isTyping(event.target) || dialogTarget.value !== null || page.panelOpen()) return
    if (dialogOpen()) return
    if (event.target instanceof Element && event.target.closest('[aria-expanded="true"]')) return
    event.preventDefault()
    void openNew(document.activeElement)
  }
  onMounted(() => document.addEventListener('keydown', onKeydown))
  onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))

  // --- Closing ---------------------------------------------------------------------------------

  function closeDialog() {
    if (dialogTarget.value === null || closing) return
    closing = true
    // Whatever the navigation ends in, a refused one (the discard question) included, the close
    // is over: closing can be asked for again.
    const stop = router.afterEach(() => {
      closing = false
      stop()
    })
    if (pushedDialogEntry) {
      pushedDialogEntry = false
      router.back()
    } else {
      void router.replace({ query: listQuery() })
    }
  }

  function onDialogKind(kind: TransactionKind) {
    const target = dialogTarget.value
    if (target?.mode !== 'new' || target.kind === kind) return
    router.replace({ query: { ...listQuery(), ...dialogQuery({ mode: 'new', kind }) } })
  }

  /**
   * Leaving the dialog's parameters (Back, another page) while something was typed asks first and
   * stays; Discard closes the dialog, which navigates again. Moving to another kind of a new
   * dialog (or filtering the list underneath) is not leaving.
   *
   * After a refused navigation to another page, Discard closes the dialog and stays on
   * Transactions: it does not go on to the page refused (ruled in Task 10). The dialog is modal,
   * so only a browser navigation gets here, and the user goes there again with one more click.
   */
  function mayLeaveDialog(from: LocationQuery, to: { path: string; query: LocationQuery }) {
    const was = dialogTargetFromQuery(from)
    const dialog = page.dialog()
    if (was === null || dialog === null) return true
    const next = to.path === route.path ? dialogTargetFromQuery(to.query) : null
    const same =
      next !== null &&
      next.mode === was.mode &&
      (was.mode === 'new' || (next.mode === 'edit' && next.id === was.id))
    if (same || !dialog.hasChanges) return true
    dialog.askDiscard()
    return false
  }
  onBeforeRouteUpdate((to, from) => mayLeaveDialog(from.query, to))
  onBeforeRouteLeave((to, from) => mayLeaveDialog(from.query, to))

  return { dialogTarget, openDialog, openNew, openRow, closeDialog, onDialogKind }
}
