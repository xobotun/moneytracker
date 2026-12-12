import { describe, it, expect, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { startJourney, type Journey } from '@/test-utils/journey'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

describe('the resize journey', { timeout: 20_000 }, () => {
  let j: Journey | null = null
  const original = window.innerWidth
  afterEach(async () => {
    window.innerWidth = original
    await j?.unmount()
    j = null
  })

  it('APP-01.13 resizing between a phone and a PC width on Transactions throws no Vue error', async () => {
    const errors: string[] = []
    let at = 0
    const spy = vi
      .spyOn(console, 'error')
      .mockImplementation((...a) => void errors.push(`${at} ${String(a).slice(0, 50)}`))
    window.innerWidth = 1280
    j = await startJourney()
    await j.goTo('/transactions')
    for (const w of [1100, 700, 390, 800, 1280, 390, 1280]) {
      window.innerWidth = w
      at = w
      window.dispatchEvent(new Event('resize'))
      await nextTick()
      await new Promise((r) => setTimeout(r, 30))
    }
    spy.mockRestore()
    expect(errors).toEqual([])
  })
})
