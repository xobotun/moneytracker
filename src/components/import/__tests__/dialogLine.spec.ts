import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { dialogLineOf } from '@/components/import/dialogLine'
import { TO_SORT } from '@/import/review'
import { useTagsStore } from '@/stores/tags'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

describe('dialogLineOf', () => {
  it("builds the dialog's line from a review line", async () => {
    const m = await h.month()
    const review = h.lineOf(m.refs.lidl)
    if (review.proposal?.action !== 'create') throw new Error('no create proposal')
    const line = dialogLineOf(m.refs.lidl)!
    expect(line).toMatchObject({
      ref: m.refs.lidl,
      textLabel: 'Lidl',
      accountLabel: 'Revolut EUR',
      // The other Lidl line of the month: Apply to others would reach it.
      sameText: 1,
      newMerchant: 'Lidl',
      newTags: [],
    })
    // The transaction the line would make, as the engine proposes it.
    expect(line.input).toMatchObject({
      account_id__from: h.ids.revolut,
      amount__from: review.proposal.input.amount__from,
      categories: review.proposal.input.categories,
    })
    // What each field was guessed from: the category from the earlier Lidl line.
    expect(line.hints.category).toEqual({
      text: 'from 1 earlier “Lidl” line',
      guessed: true,
      value: h.ids.groceries,
    })
    // The bank's line, as the statement gave it.
    expect(line.raw).toContain('Lidl')
    expect(line.raw).toContain('2026-11-03 18:41:07')
  })

  it('names what a merchant and a category were guessed from', async () => {
    const m = await h.month()
    // REWE.de adds to Pavel's typed Rewe row: its merchant matches by name.
    const line = dialogLineOf(m.refs.rewe)!
    expect(line.hints.merchant).toEqual({
      text: "the merchant's name matches “REWE.de”",
      guessed: true,
      value: h.ids.rewe,
    })
    expect(line.hints.category).toMatchObject({ guessed: true, value: h.ids.groceries })
  })

  it('prefers the edit kept for the line to its preview', async () => {
    const m = await h.month()
    const edit = h.editOf(h.lineOf(m.refs.lidl), h.ids.household)
    await h.store.keep(m.refs.lidl, edit, { applyToOthers: false, always: false })
    const line = dialogLineOf(m.refs.lidl)!
    expect(line.input).toEqual(edit.input)
    expect(line.input.categories[0]!.category_id).toBe(h.ids.household)
  })

  it('a field with nothing found has no guess, and its hint names none', async () => {
    const m = await h.month()
    // nahkauf: known nowhere, so its category waits.
    const line = dialogLineOf(m.refs.nahkauf)!
    expect(line.hints.category?.guessed).toBe(false)
    expect(line.hints.category?.value).toBeNull()
    expect(line.hints.merchant).toBeUndefined()
  })

  it('names the "To sort" category the review stages, which the tags do not hold', async () => {
    const m = await h.month()
    const line = dialogLineOf(m.refs.nahkauf)!
    const toSort = line.input.categories[0]!.category_id
    expect(useTagsStore().byId.has(toSort)).toBe(false)
    expect(line.newTags).toEqual([
      { id: toSort, input: expect.objectContaining({ kind: 'category', name: TO_SORT }) },
    ])
  })

  it('reads the pair of a move between own accounts as one line, with both bank lines', async () => {
    const m = await h.month()
    const line = dialogLineOf(m.refs.pocketOut)!
    expect(line.raw.split('\n')).toHaveLength(2)
    expect(dialogLineOf(m.refs.pocketIn)!.ref).toBe(line.ref)
  })

  it('gives nothing for a line with no transaction to edit, or none in the review', async () => {
    const m = await h.month()
    // Uber waits on a choice between two rows; Kiosk was reverted: neither proposes a transaction.
    expect(dialogLineOf(m.refs.uber)).toBeNull()
    expect(dialogLineOf(m.refs.reverted)).toBeNull()
    expect(dialogLineOf('gone:0')).toBeNull()
  })
})
