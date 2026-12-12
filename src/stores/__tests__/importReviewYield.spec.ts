import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { setYieldForTests, YIELD_EVERY } from '@/import/yieldToMain'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// MTKR-190: the import's work over every line hands the main thread back between chunks. Every
// statement line is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => {
  setYieldForTests(null)
  return teardownImportHarness(h)
})

const LINES = YIELD_EVERY * 2 + 100

const statement = () =>
  csv(
    ...Array.from({ length: LINES }, (_, i) =>
      row({
        Description: `Shop ${i}`,
        'Started Date': `2026-03-05 ${String(8 + (i % 12)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00`,
        'Completed Date': `2026-03-05 ${String(8 + (i % 12)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:30`,
        Amount: `-${(i % 90) + 1}.${String(i % 100).padStart(2, '0')}`,
        Balance: '5000.00',
      }),
    ),
  )

describe('a big statement is read and reviewed', () => {
  it('STAGE-20.1 gives the thread back between chunks of lines and keeps every line', async () => {
    let yields = 0
    setYieldForTests(async () => {
      yields += 1
    })
    const file = await h.drop(statement(), 'big.csv')
    expect(file.lines).toBe(LINES)
    // Two chunk boundaries in each of the two loops over the lines, and the pauses around the build.
    expect(yields).toBeGreaterThanOrEqual(4)
    expect(h.store.review?.lines.length).toBe(LINES)
  })
})
