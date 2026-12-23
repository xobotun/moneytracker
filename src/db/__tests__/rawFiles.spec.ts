import { describe, expect, it } from 'vitest'
import { assembleFile, loadKeptCopy, openExisting, saveKeptCopy, type RawBlock } from '../rawFiles'
import { fakeIndexedDb } from '@/test-utils/fakeIndexedDb'

// The raw export reads the database file as IDBBatchAtomicVFS stores it, without SQLite (APP-13.4).
// `fake-indexeddb` is not installed: the assembly of the blocks is tested on its own, the parts
// without key ranges over a small fake (`src/test-utils/fakeIndexedDb.ts`), and the reading of
// the blocks in a browser (MTKR-388 report).

const PATH = '/moneytracker.db'

function block(offset: number | string, version: number, bytes: number[], fileSize?: number): RawBlock {
  const b: RawBlock = { path: PATH, offset, version, data: Uint8Array.from(bytes) }
  if (fileSize !== undefined) b.fileSize = fileSize
  return b
}

describe('assembleFile (APP-13.4)', () => {
  it('APP-13.4 rebuilds a file from its blocks as the VFS reads it, newest committed version first', () => {
    const file = assembleFile([
      // Block 0: version 0 first, then -2 committed (newer, smaller); its size says 12 bytes.
      block(0, 0, [9, 9, 9, 9], 8),
      block(0, -2, [1, 2, 3, 4], 12),
      // At 4: the old version 0 and the committed -2; -2 wins.
      block(-4, 0, [7, 7, 7, 7]),
      block(-4, -2, [5, 6, 7, 8]),
      // At 8: a version -3 of a write never committed (newer than block 0's) is left out.
      block(-8, -1, [10, 11, 12, 13]),
      block(-8, -3, [99, 99, 99, 99]),
      // The VFS's own bookkeeping record.
      block('purge', 0, [42]),
    ])
    expect(Array.from(file!)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13])
  })

  it('APP-13.4 cuts the file at its stored size, reads a part no block covers as zeros, and lets block 0 win over its own range', () => {
    const file = assembleFile([
      block(0, -1, [1, 2, 3, 4, 5, 6], 14),
      // Overlaps block 0's data: the VFS reads those bytes from block 0.
      block(-4, -1, [70, 80, 90, 100]),
      // Nothing at 8 to 9; a block past the size is cut.
      block(-10, -1, [11, 12, 13, 14, 15, 16]),
    ])
    expect(Array.from(file!)).toEqual([1, 2, 3, 4, 5, 6, 90, 100, 0, 0, 11, 12, 13, 14])
  })

  it('APP-13.4 no block 0 means no such file', () => {
    expect(assembleFile([])).toBeNull()
    expect(assembleFile([block(-4, 0, [1, 2])])).toBeNull()
  })
})

describe('the IndexedDB parts without key ranges (APP-13.4, APP-13.6)', () => {
  it('APP-13.4 looking for a file whose IndexedDB database does not exist creates none', async () => {
    const idb = fakeIndexedDb()

    expect(await openExisting('moneytracker-import', idb.factory)).toBeNull()
    expect(await loadKeptCopy(idb.factory)).toBeNull()
    expect([...idb.databases.keys()]).toEqual([])
  })

  it('APP-13.6 a newer kept copy replaces the older one: one copy is kept, never more', async () => {
    const idb = fakeIndexedDb()

    await saveKeptCopy({ bytes: Uint8Array.from([1, 1]), keptAtUtc: '2026-12-01T10:00:00.000Z' }, idb.factory)
    await saveKeptCopy({ bytes: Uint8Array.from([2, 2]), keptAtUtc: '2026-12-02T10:00:00.000Z' }, idb.factory)

    const files = idb.databases.get('moneytracker-damaged')?.stores.get('files')
    expect(files?.size).toBe(1)
    const kept = await loadKeptCopy(idb.factory)
    expect(Array.from(kept!.bytes)).toEqual([2, 2])
    expect(kept!.keptAtUtc).toBe('2026-12-02T10:00:00.000Z')
  })
})
