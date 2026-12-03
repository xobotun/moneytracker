import { describe, expect, it } from 'vitest'
import { formatBytes } from '../bytes'

describe('formatBytes', () => {
  it('says bytes, KB and MB by size', () => {
    expect(formatBytes(0)).toBe('0 bytes')
    expect(formatBytes(1023)).toBe('1023 bytes')
    expect(formatBytes(1024)).toBe('1 KB')
    expect(formatBytes(150 * 1024)).toBe('150 KB')
    expect(formatBytes(1.25 * 1024 * 1024)).toBe('1.3 MB')
  })
})
