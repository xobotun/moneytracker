import { describe, expect, it } from 'vitest'
import { csv, row } from './csvFixtures'
import { readStatement } from '../detect'

const bytesOf = (s: string): ArrayBuffer => {
  const u = new TextEncoder().encode(s)
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer
}

describe('readStatement', () => {
  it('recognises a Revolut CSV by its header', async () => {
    const r = await readStatement({ name: 'a.csv', bytes: bytesOf(csv(row())) })
    expect(r.format).toBe('revolut-csv')
    expect(r.lines).toHaveLength(1)
    expect(r.note).toBeNull()
  })

  it('lists anything else as not recognised', async () => {
    for (const bytes of [bytesOf('a,b\n1,2\n'), bytesOf('%PDF-1.7\n...')]) {
      const r = await readStatement({ name: 'x', bytes })
      expect(r.format).toBe('unknown')
      expect(r.note).toBe('Not recognised')
      expect(r.lines).toEqual([])
      expect(r.hints.file_name).toBe('x')
    }
  })

  it('hashes the bytes', async () => {
    const r = await readStatement({ name: 'a.txt', bytes: bytesOf('abc') })
    expect(r.content_hash).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})
