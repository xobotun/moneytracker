import { describe, expect, it } from 'vitest'
import { csv, row } from './csvFixtures'
import { READERS, readStatement, type FormatReader } from '../detect'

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

  it('gives a PDF to the readers as bytes with no text', async () => {
    const seen: (string | null)[] = []
    const spy: FormatReader = {
      format: 'revolut-pdf',
      balance_models: {},
      recognises: (_f, text) => {
        seen.push(text)
        return false
      },
      read: () => Promise.reject(new Error('unused')),
    }
    READERS.push(spy)
    try {
      await readStatement({ name: 'a.pdf', bytes: bytesOf('%PDF-1.7\nstuff') })
    } finally {
      READERS.splice(READERS.indexOf(spy), 1)
    }
    expect(seen).toEqual([null])
  })

  it('lists a file it cannot read with its reason and keeps the others', async () => {
    const good = bytesOf(csv(row()))
    const bad = bytesOf(csv(row(), row({ State: 'WEIRD' })))
    const [a, b] = await Promise.all([
      readStatement({ name: 'good.csv', bytes: good }),
      readStatement({ name: 'bad.csv', bytes: bad }),
    ])
    expect(a.lines).toHaveLength(1)
    expect(a.error).toBeNull()
    expect(b.format).toBe('unknown')
    expect(b.lines).toEqual([])
    expect(b.note).toBe('Not readable')
    expect(b.error).toMatch(/row 2.*unknown state "WEIRD"/)
    expect(b.hints.file_name).toBe('bad.csv')
    expect(b.content_hash).toHaveLength(64)
  })
})
