import { describe, expect, it } from 'vitest'

describe('the unit suite zone', () => {
  it('runs in the pinned zone', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(process.env.MT_TEST_TZ ?? 'Europe/Berlin')
  })
})
