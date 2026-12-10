import { describe, it, expect } from 'vitest'
import { nameBasedId, newId, timedNameBasedId } from '../uuid'

describe('newId', () => {
  it('returns a 36-character UUID string', () => {
    const id = newId()
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('produces lexicographically sortable ids over time', async () => {
    const a = newId()
    await new Promise((r) => setTimeout(r, 5))
    const b = newId()
    expect(a < b).toBe(true)
  })

  it('returns unique ids on rapid calls', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => newId()))
    expect(ids.size).toBe(1000)
  })

  it('keeps creation order even within the same millisecond', () => {
    // 1000 ids in a tight loop share milliseconds; UUIDv7's counter must still
    // make them sort in generation order (the reason v7 was chosen for PKs).
    const ids = Array.from({ length: 1000 }, () => newId())
    expect([...ids].sort()).toEqual(ids)
  })
})

describe('timedNameBasedId', () => {
  const at = new Date('2026-11-07T17:30:20.000Z')

  it('is UUIDv7-shaped, its time bits the moment and the rest the name hash', () => {
    const id = timedNameBasedId(at, 'import_transaction', 'line-1')
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    // The first 48 bits are the moment's milliseconds.
    expect(parseInt(id.replace(/-/g, '').slice(0, 12), 16)).toBe(at.getTime())
    // The rest comes from the same name hash nameBasedId takes (its version and variant left out).
    const hash = nameBasedId('import_transaction', 'line-1').replace(/-/g, '')
    const bits = hash.slice(0, 12) + hash.slice(13, 16) + hash.slice(17)
    const hex = id.replace(/-/g, '')
    expect(hex.slice(13, 16)).toBe(bits.slice(0, 3))
    expect(parseInt(hex[16]!, 16) & 3).toBe(parseInt(bits[3]!, 16) & 3)
    expect(hex.slice(17)).toBe(bits.slice(4, 19))
  })

  it('TZ-15.4 is the same for the same moment and key, and differs when either does', () => {
    const id = timedNameBasedId(at, 'import_transaction', 'line-1')
    expect(timedNameBasedId(new Date(at.getTime()), 'import_transaction', 'line-1')).toBe(id)
    expect(timedNameBasedId(at, 'import_transaction', 'line-2')).not.toBe(id)
    expect(timedNameBasedId(new Date(at.getTime() + 1), 'import_transaction', 'line-1')).not.toBe(
      id,
    )
    // The parts are kept apart as nameBasedId keeps them.
    expect(timedNameBasedId(at, 'a|b', 'c')).not.toBe(timedNameBasedId(at, 'a', 'b|c'))
  })

  it('sorts by its moment, among ids newId makes', () => {
    const earlier = timedNameBasedId(new Date('2024-01-01T00:00:00.000Z'), 'x', 'zzz')
    const later = timedNameBasedId(new Date('2024-01-01T00:00:00.001Z'), 'x', 'aaa')
    expect(earlier < later).toBe(true)
    expect(later < newId()).toBe(true)
  })

  it('refuses a moment outside the 48 bits of milliseconds', () => {
    expect(() => timedNameBasedId(new Date(-1), 'x')).toThrow()
    expect(() => timedNameBasedId(new Date(2 ** 48), 'x')).toThrow()
    expect(() => timedNameBasedId(new Date(Number.NaN), 'x')).toThrow()
    expect(timedNameBasedId(new Date(0), 'x').startsWith('00000000-0000-7')).toBe(true)
  })
})
