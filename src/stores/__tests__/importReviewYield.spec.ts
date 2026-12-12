import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { CURRENT_PART } from '@/components/import/__tests__/harness'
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

const statement = (count: number) =>
  csv(
    ...Array.from({ length: count }, (_, i) =>
      row({
        Description: `Shop ${i}`,
        'Started Date': `2026-03-05 ${String(8 + (i % 12)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00`,
        'Completed Date': `2026-03-05 ${String(8 + (i % 12)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:30`,
        Amount: `-${(i % 90) + 1}.${String(i % 100).padStart(2, '0')}`,
        Balance: '5000.00',
      }),
    ),
  )

/**
 * The yields a `count`-line statement makes when dropped (its lines have no account yet), and
 * when its part is then given one (the review is built again with every line keyed).
 */
async function dropCounting(count: number) {
  let yields = 0
  setYieldForTests(async () => {
    yields += 1
  })
  const file = await h.drop(statement(count), `statement-${count}.csv`)
  const dropped = yields
  yields = 0
  await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
  return { file, dropped, withAccount: yields }
}

describe('a big statement is read and reviewed', () => {
  it('STAGE-20.1 gives the thread back between chunks of lines and keeps every line', async () => {
    // A short statement fills no chunk: its yields are the pauses around the build, which every build makes.
    const small = await dropCounting(10)
    // A fresh review each: a second file joins the first one's lines and its part's account.
    await teardownImportHarness(h)
    h = await setupImportHarness()
    const big = await dropCounting(LINES)
    expect(big.file.lines).toBe(LINES)
    // LINES = 2 * YIELD_EVERY + 100: two chunk boundaries in each loop over the lines. Without an
    // account only the first loop (the recorded lines) runs; with one the second (over the keyed
    // lines) runs too. Exact counts: a loop that is not chunked takes two off, `>=` would miss it.
    expect(big.dropped).toBe(small.dropped + 2)
    expect(big.withAccount).toBe(small.withAccount + 4)
    expect(h.store.review?.lines.length).toBe(LINES)
  })
})
