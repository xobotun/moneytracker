import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
  type ImportHarnessMonth,
} from '@/components/import/__tests__/harness'
import { pageText, settle } from '@/components/tags/__tests__/dom'
import ImportView from '@/views/ImportView.vue'
import { useAccountsStore } from '../accounts'
import { useTagsStore } from '../tags'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// MTKR-331: coming back to the Import page shows the review the store holds at once and reads
// staging again behind it. Every statement line is made up.

let h: ImportHarness
let m: ImportHarnessMonth
beforeEach(async () => {
  h = await setupImportHarness()
  m = await h.month()
})
afterEach(() => teardownImportHarness(h))

/** Makes the next reads of the staged lines wait until `release()`; `reads` counts them. */
function holdStagingReads() {
  const real = held.staging!.lines.bind(held.staging!)
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const state = { reads: 0, release }
  vi.spyOn(held.staging!, 'lines').mockImplementation(async () => {
    state.reads += 1
    // Only the refresh's read waits; any other read goes through, so an answer that did not
    // queue behind the refresh would be written at once.
    if (state.reads === 1) await gate
    return real()
  })
  return state
}

const stagedTick = async (ref: string) =>
  (await held.staging!.lines()).find((l) => l.ref === ref)?.choice?.ticked

describe('a return visit to the Import page', () => {
  it('STAGE-11.9 shows the held review before the refresh has finished, with "Updating…"', async () => {
    const gate = holdStagingReads()
    const w = await h.mount(ImportView, { stubs: { TransactionDialog: true, ReviewList: true } })
    await settle()
    expect(gate.reads).toBeGreaterThan(0)
    expect(h.store.refreshing).toBe(true)
    expect(pageText()).toContain('Continue the review')
    expect(pageText()).toContain('Updating…')
    gate.release()
    await vi.waitFor(() => expect(h.store.refreshing).toBe(false))
    await settle()
    expect(pageText()).toContain('Continue the review')
    expect(pageText()).not.toContain('Updating…')
    w.unmount()
  })

  it('STAGE-11.9 an answer given during the refresh is written after it, on the refreshed review', async () => {
    const before = await stagedTick(m.refs.lidl)
    const shown = h.lineOf(m.refs.lidl).ticked
    const gate = holdStagingReads()
    const refresh = h.store.load()
    expect(h.store.refreshing).toBe(true)
    const answer = h.store.setTicked([m.refs.lidl], !before)
    await settle()
    // The refresh still waits for its read, so the answer has not been written.
    expect(gate.reads).toBe(1)
    expect(h.store.refreshing).toBe(true)
    expect(await stagedTick(m.refs.lidl)).toBe(before)
    expect(h.lineOf(m.refs.lidl).ticked).toBe(shown)
    gate.release()
    await Promise.all([refresh, answer])
    expect(h.store.refreshing).toBe(false)
    expect(await stagedTick(m.refs.lidl)).toBe(!before)
    expect(h.lineOf(m.refs.lidl).ticked).toBe(!before)
  })

  it('STAGE-11.9 does not read the tags and accounts again while the app holds them', async () => {
    const tags = vi.spyOn(useTagsStore(h.pinia), 'load')
    const accounts = vi.spyOn(useAccountsStore(h.pinia), 'load')
    expect(useTagsStore(h.pinia).loaded).toBe(true)
    await h.store.load()
    expect(tags).not.toHaveBeenCalled()
    expect(accounts).not.toHaveBeenCalled()
  })
})
