// APP-08.5: Escape on a closed Select closes the dialog around it.
//
// PrimeVue 4.5.4's `Select.onEscapeKey` always stops the key's propagation, and
// its Dialog closes from a `keydown` listener on `document`, so a dialog never
// hears Escape typed in a Select whose list is closed. One capture-phase listener
// on the document acts on exactly that case: the key's target is inside a Select
// whose combobox is not expanded, and the Select is inside a dialog. It stops the
// key and sends a fresh Escape to the document, which the Dialog hears. An open
// list still closes first (its combobox is expanded, so the listener leaves it).

/** Per document: how many installs have not been stopped yet. The listener stays until the last stop. */
const live = new WeakMap<Document, number>()

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' && event.code !== 'Escape') return
  if (!(event.target instanceof Element)) return
  const select = event.target.closest('[data-pc-name="select"]')
  // A Dialog only: a Popover also has role="dialog" but closes by its own rules.
  if (!select || !select.closest('[data-pc-name="dialog"]')) return
  const combobox = select.querySelector('[role="combobox"]')
  if (!combobox || combobox.getAttribute('aria-expanded') === 'true') return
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
