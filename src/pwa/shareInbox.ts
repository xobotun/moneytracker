// The inbox of files another app shared to the installed app (Android's "Send to", import design
// §12.1): the service worker receives the Web Share Target's POST, keeps the files in Cache
// Storage and opens the Import page, which stages them through the import store and empties the
// inbox once they are staged. Page Task P14 fills this in; until then the inbox is always empty.

/** What the service worker kept, and how to empty it. */
export interface SharedInbox {
  /** The files shared and not staged yet, as the other app sent them. */
  files: File[]
  /** Empties the inbox: called only once the files are staged. */
  clear(): Promise<void>
}

/** The inbox in `storage` (the browser's Cache Storage by default). Gives no files until P14. */
export async function readSharedInbox(storage?: CacheStorage): Promise<SharedInbox> {
  void storage
  return { files: [], clear: async () => {} }
}
