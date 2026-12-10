// APP-08.5: Escape on a closed Select closes the dialog around it.
//
// PrimeVue 4.5.4's `Select.onEscapeKey` always stops the key's propagation, and
// its Dialog closes from a `keydown` listener on `document`, so a dialog never
// hears Escape typed in a Select whose list is closed. One capture-phase listener
// on the document acts on exactly that case: the key's target is inside a Select
// whose combobox is not expanded, and the Select is inside a dialog. It stops the
// key and sends a fresh Escape to the document, which the Dialog hears. An open
// list still closes first (its combobox is expanded, so the listener leaves it).

const installed = new WeakMap<Document, (event: KeyboardEvent) => void>()

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' && event.code !== 'Escape') return
  if (!(event.target instanceof Element)) return
  const select = event.target.closest('[data-pc-name="select"]')
  if (!select || !select.closest('[role="dialog"]')) return
  const combobox = select.querySelector('[role="combobox"]')
  if (!combobox || combobox.getAttribute('aria-expanded') === 'true') return
  event.stopPropagation()
  event.preventDefault()
  const doc = event.target.ownerDocument
  doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))
}

/** Installs the listener once per document (a second call does nothing); the returned function removes it. */
export function installSelectEscape(doc: Document = document): () => void {
  if (!installed.has(doc)) {
    installed.set(doc, onKeydown)
    doc.addEventListener('keydown', onKeydown, true)
  }
  return () => {
    const handler = installed.get(doc)
    if (!handler) return
    doc.removeEventListener('keydown', handler, true)
    installed.delete(doc)
  }
}
