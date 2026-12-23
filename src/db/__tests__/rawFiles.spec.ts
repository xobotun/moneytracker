import { describe, expect, it } from 'vitest'
import { assembleFile, type RawBlock } from '../rawFiles'

// The raw export reads the database file as IDBBatchAtomicVFS stores it, without SQLite (APP-13.4).
// No fake IndexedDB is installed, so the assembly of the blocks is tested on its own; the reading
// from IndexedDB is checked in a browser (MTKR-388 report).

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
