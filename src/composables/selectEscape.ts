// APP-08.5: Escape in a select of a dialog does what Escape does anywhere else in it.
//
// PrimeVue 4.5.4's Dialog closes from a `keydown` listener on `document`, and the
// selects disagree about that key. `Select.onEscapeKey` always stops its
// propagation, so a dialog never hears Escape typed in a Select whose list is
// closed. `MultiSelect` stops it only while its list is open. `AutoComplete` and
// `TreeSelect` never stop it, so Escape that closes their list also closes the
// dialog. One capture-phase listener on the document makes the four alike:
//   - closed list, select inside a dialog: it stops the key and sends a fresh
//     Escape to the document, which the Dialog hears;
//   - open list: the select closes its list as it does now, and a listener on the
//     select's own element, one step after the select's handler, stops the key so
//     the dialog stays.
// A Popover also has role="dialog" but closes by its own rules: only a Dialog counts.

const SELECT_KINDS = ['select', 'multiselect', 'autocomplete', 'treeselect']
const SELECTOR = SELECT_KINDS.map((k) => `[data-pc-name="${k}"]`).join(',')

/** Per document: how many installs have not been stopped yet. The listener stays until the last stop. */
const live = new WeakMap<Document, number>()

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' && event.code !== 'Escape') return
  if (!(event.target instanceof Element)) return
  const select = event.target.closest(SELECTOR)
  if (!select || !select.closest('[data-pc-name="dialog"]')) return
  const combobox = select.querySelector('[role="combobox"]')
  if (!combobox) return
  if (combobox.getAttribute('aria-expanded') === 'true') {
    // The list closes first: let the select handle the key, then keep it from the dialog.
    const keepFromDialog = (e: Event) => e.stopPropagation()
    select.addEventListener('keydown', keepFromDialog, { once: true })
    setTimeout(() => select.removeEventListener('keydown', keepFromDialog), 0)
    return
  }
  event.stopPropagation()
  event.preventDefault()
  const doc = event.target.ownerDocument
  doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))
}

/**
 * Installs the listener on the document, or joins the one already there. The
 * returned function ends this install only, and does nothing when called again;
 * the listener goes when the last install has been stopped.
 */
export function installSelectEscape(doc: Document = document): () => void {
  const count = live.get(doc) ?? 0
  if (count === 0) doc.addEventListener('keydown', onKeydown, true)
  live.set(doc, count + 1)
  let active = true
  return () => {
    if (!active) return
    active = false
    const left = (live.get(doc) ?? 1) - 1
    if (left > 0) {
      live.set(doc, left)
      return
    }
    live.delete(doc)
    doc.removeEventListener('keydown', onKeydown, true)
  }
}
