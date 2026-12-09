// The inbox of files another app shared to the installed app (Android's "Send to", import design
// §12.1): the service worker (public/share-target-sw.js, which must use the same cache name and
// header as here) receives the Web Share Target's POST, keeps the files in Cache Storage and opens
// the Import page, which stages them through the import store and empties the inbox once they are
// staged. Nothing here logs a file's contents.

/** The cache the service worker keeps shared files in. */
const INBOX_CACHE = 'moneytracker-share-inbox'
/** The header holding the file's name, `encodeURIComponent`-encoded. */
const NAME_HEADER = 'X-File-Name'

/** What the service worker kept, and how to empty it. */
export interface SharedInbox {
  /** The files shared and not staged yet, as the other app sent them, in the order received. */
  files: File[]
  /** Empties the inbox: called only once the files are staged. */
  clear(): Promise<void>
}

/** `<received ms>-<index>` of an inbox key, for the order received. */
function receivedOrder(url: string): [number, number] {
  const [ms, index] = (url.split('/').pop() ?? '').split('-')
  return [Number(ms), Number(index)]
}

/**
 * The inbox in `storage` (the browser's Cache Storage by default): empty when Cache Storage is
 * missing or the inbox does not exist (reading never creates it).
 */
export async function readSharedInbox(
  storage: CacheStorage | undefined = globalThis.caches,
): Promise<SharedInbox> {
  if (!storage || !(await storage.has(INBOX_CACHE))) return { files: [], clear: async () => {} }
  const cache = await storage.open(INBOX_CACHE)
  const keys = [...(await cache.keys())].sort((a, b) => {
    const [ams = 0, ai = 0] = receivedOrder(a.url)
    const [bms = 0, bi = 0] = receivedOrder(b.url)
    return ams - bms || ai - bi
  })
  const files: File[] = []
  for (const key of keys) {
    const response = await cache.match(key)
    if (!response) continue
    const name = decodeURIComponent(response.headers.get(NAME_HEADER) ?? 'statement')
    const type = response.headers.get('Content-Type') ?? ''
    files.push(
      new File([await response.arrayBuffer()], name, {
        type: type === 'application/octet-stream' ? '' : type,
      }),
    )
  }
  return {
    files,
    clear: async () => {
      await storage.delete(INBOX_CACHE)
    },
  }
}
