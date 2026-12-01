// The Web Share Target's handler (import design §12.1), imported by the generated service worker
// (`workbox.importScripts` in vite.config.ts). A classic script: importScripts cannot load a
// module. Android's "Send to → Money Tracker" POSTs the statement files as multipart form data to
// `<scope>share-target`; the worker keeps them in Cache Storage and redirects to the Import page,
// which stages them (src/pwa/shareInbox.ts reads the inbox: it must use the same cache name and the
// same X-File-Name header as here). The worker never logs a file's contents or a reason that may
// quote them.
//
// Names both sides share: the action `share-target`, the form field `statements`, the cache
// `moneytracker-share-inbox`, the header `X-File-Name` (the file's name, encodeURIComponent-encoded:
// headers hold Latin-1 only), the redirects `import?shared=1` and `import?shared=error`.

const INBOX_CACHE = 'moneytracker-share-inbox'
const FIELD = 'statements'

/**
 * Keeps each file of the form's `statements` field in the inbox.
 * @param {Request} request
 * @param {string} scope
 */
async function keepFiles(request, scope) {
  const form = await request.formData()
  const received = Date.now()
  const cache = await caches.open(INBOX_CACHE)
  let index = 0
  for (const entry of form.getAll(FIELD)) {
    if (typeof entry === 'string') continue
    const headers = new Headers({
      'Content-Type': entry.type || 'application/octet-stream',
      'X-File-Name': encodeURIComponent(entry.name),
    })
    await cache.put(
      new URL(`share-inbox/${received}-${index}`, scope).href,
      new Response(await entry.arrayBuffer(), { headers }),
    )
    index += 1
  }
}

/**
 * @param {Request} request
 * @param {string} scope
 * @returns {Promise<Response>}
 */
async function receive(request, scope) {
  let target = 'import?shared=1'
  try {
    await keepFiles(request, scope)
  } catch {
    target = 'import?shared=error'
  }
  return Response.redirect(new URL(target, scope).href, 303)
}

self.addEventListener('fetch', (/** @type {any} */ event) => {
  const scope = /** @type {any} */ (self).registration.scope
  const request = event.request
  if (request.method !== 'POST' || request.url !== new URL('share-target', scope).href) return
  event.respondWith(receive(request, scope))
})
