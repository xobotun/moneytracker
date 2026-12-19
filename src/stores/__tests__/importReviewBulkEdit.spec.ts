import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// MTKR-350: the bulk edit of the selected lines. Every statement line is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const categoriesOf = (ref: string) =>
  h.lineOf(ref).proposal !== null && 'input' in h.lineOf(ref).proposal!
    ? (h.lineOf(ref).proposal as { input: { categories: { category_id: string | null }[] } }).input
        .categories
    : []

describe('bulk edit of the selected lines', () => {
  it('STAGE-02.8 gives the category to the main part of each line that can take it, nothing else changes', async () => {
    const m = await h.month()
    const before = h.lineOf(m.refs.yerevan).proposal as { input: { amount__from: unknown; categories: unknown[] } }
    const feeParts = before.input.categories.length
    const result = await h.store.bulkEdit([m.refs.lidl, m.refs.yerevan, m.refs.nahkauf], {
      category: h.ids.household,
    })
    expect(result).toMatchObject({ changed: 3 })
    for (const ref of [m.refs.lidl, m.refs.nahkauf]) {
      expect(categoriesOf(ref).map((c) => c.category_id)).toEqual([h.ids.household])
      expect(h.lineOf(ref).ticked).toBe(true)
    }
    // The fee part of a line with a fee keeps its own category; the amount stays.
    const yerevan = h.lineOf(m.refs.yerevan).proposal as typeof before
    expect(yerevan.input.categories).toHaveLength(feeParts)
    expect(yerevan.input.amount__from).toEqual(before.input.amount__from)
    expect(
      (yerevan.input.categories as { category_id: string | null }[]).filter(
        (c) => c.category_id === h.ids.household,
      ),
    ).toHaveLength(1)
    // nahkauf had no category: it no longer waits for one.
    expect(h.lineOf(m.refs.nahkauf).missing).not.toContain('category')
  })

  it('STAGE-02.8 writes only the fields given: a merchant alone leaves the category as it was', async () => {
    const m = await h.month()
    const was = categoriesOf(m.refs.lidl).map((c) => c.category_id)
    const result = await h.store.bulkEdit([m.refs.lidl], { merchant: h.ids.rewe })
    expect(result.changed).toBe(1)
    expect(categoriesOf(m.refs.lidl).map((c) => c.category_id)).toEqual(was)
    const line = h.lineOf(m.refs.lidl).proposal as { input: { merchant_id: string | null } }
    expect(line.input.merchant_id).toBe(h.ids.rewe)
  })

  it('STAGE-02.10 leaves a line that is no new transaction of its own as it is, and counts it', async () => {
    const m = await h.month()
    const others = [m.refs.pocketOut, m.refs.rewe, m.refs.uber, m.refs.revPayment]
    const before = JSON.stringify(others.map((r) => h.lineOf(r)))
    const result = await h.store.bulkEdit([m.refs.lidl, ...others], { category: h.ids.household })
    expect(result.changed).toBe(1)
    expect(result.skipped.not_own).toBe(others.length)
    expect(JSON.stringify(others.map((r) => h.lineOf(r)))).toBe(before)
  })

  it('STAGE-02.10 a transfer takes no category: it is left as it is', async () => {
    const m = await h.month()
    const result = await h.store.bulkEdit([m.refs.pocketOut], { category: h.ids.household })
    expect(result.changed).toBe(0)
  })

  it('STAGE-02.11 writes the lines in one staging transaction and builds the review once', async () => {
    const m = await h.month()
    const refs = [m.refs.lidl, m.refs.yerevan, m.refs.nahkauf]
    const writes = vi.spyOn(held.staging!, 'transaction')
    const reads = vi.spyOn(held.staging!, 'lines')
    await h.store.bulkEdit(refs, { category: h.ids.household }, { later: true })
    expect(writes).toHaveBeenCalledTimes(1)
    expect(reads).not.toHaveBeenCalled()
    await h.store.settled()
    expect(reads).toHaveBeenCalledTimes(1)
    for (const ref of refs) expect(categoriesOf(ref).map((c) => c.category_id)).toContain(h.ids.household)
  })

  it('STAGE-02.12 an edited line is kept as the user’s own choice, ticked, not as one it follows', async () => {
    const m = await h.month()
    const result = await h.store.bulkEdit([m.refs.lidl], { category: h.ids.household })
    expect(result.changed).toBe(1)
    await h.store.settled()
    const kept = h.store.staged.find((l) => l.ref === m.refs.lidl)!.choice!
    expect(kept.edit?.follows).toBeUndefined()
    expect(kept.ticked).toBe(true)
  })
})
