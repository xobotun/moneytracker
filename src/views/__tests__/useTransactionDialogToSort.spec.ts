import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref, type EffectScope } from 'vue'
import {
  CURRENT_PART,
  cardPayment,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { dialogLineOf } from '@/components/import/dialogLine'
import { csv } from '@/import/__tests__/csvFixtures'
import type { ShortId } from '@/db/shortId'
import { useTagsStore } from '@/stores/tags'
import { setTag } from '@/transactions/draft'
import { useTransactionDialog, type DialogTarget } from '../useTransactionDialog'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The review's "To sort" in the transaction dialog once an earlier Import made it a real tag
// (task R3, item 5), over the Import page's harness: every line made up.

let h: ImportHarness
let scope: EffectScope
let dialog: ReturnType<typeof useTransactionDialog>
const target = ref<DialogTarget | null>(null)

beforeEach(async () => {
  h = await setupImportHarness()
  target.value = null
  scope = effectScope()
  dialog = scope.run(() => useTransactionDialog(target, ref<ShortId | null>(null)))!
})
afterEach(async () => {
  scope.stop()
  await teardownImportHarness(h)
})

const NO_ALSO = { applyToOthers: false, always: false }

/** Opens the review line holding `ref` in the dialog and waits for its draft. */
async function openLine(lineRef: string) {
  const line = dialogLineOf(lineRef)
  if (line === null) throw new Error(`no dialog line for ${lineRef}`)
  target.value = null
  await vi.waitFor(() => expect(dialog.draft.value).toBeNull())
  target.value = { mode: 'import', line }
  await vi.waitFor(() => expect(dialog.draft.value).not.toBeNull())
  return line
}

/** The live "To sort" category, which an Import made. */
function liveToSort(): ShortId {
  const found = useTagsStore().tags.filter(
    (t) => t.kind === 'category' && t.name === 'To sort' && t.deleted_at_utc === null,
  )
  expect(found).toHaveLength(1)
  return found[0]!.id
}

/**
 * The month, with nahkauf (no category) saved now into "To sort", which makes it a real tag;
 * then a later statement whose line nobody knows, so it has no category either.
 */
async function laterLine(o: { discard: boolean }): Promise<string> {
  const m = await h.month()
  await h.store.saveNow(m.refs.nahkauf, null, NO_ALSO)
  const toSort = liveToSort()
  if (o.discard) await h.store.discard()
  const file = await h.drop(
    csv(cardPayment('Kiosk Mitte', '2026-11-20 12:00:00', '-4.50', { Balance: '600.00' })),
    'later.csv',
  )
  await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
  const ref = `${file.id}:0`
  // The review fills the category it lacks with the live "To sort".
  const line = h.lineOf(ref)
  expect(line.missing).toContain('category')
  expect(dialogLineOf(ref)!.input.categories.map((c) => c.category_id)).toEqual([toSort])
  return ref
}

describe('the review\'s "To sort" once it is a real tag', () => {
  for (const discard of [false, true]) {
    it(`a later line with no category opens with no category${discard ? ' (after Discard)' : ''}`, async () => {
      const ref = await laterLine({ discard })
      await openLine(ref)
      expect(dialog.draft.value!.category?.value).toBeNull()
      expect(dialog.resolved.value!.category.value).toBeNull()
      // Kept untouched, it still carries no category: the line waits for one.
      const edit = await dialog.keep()
      expect(edit.input.categories).toEqual([])
    })
  }

  it('an explicit pick of "To sort" is kept', async () => {
    const ref = await laterLine({ discard: false })
    const toSort = liveToSort()
    await openLine(ref)
    dialog.change((d) => setTag(d, 'category', toSort))
    const edit = await dialog.keep()
    expect(edit.input.categories.map((c) => c.category_id)).toEqual([toSort])
  })

  it('an explicit pick of "To sort" the review counts as an answer opens again as picked', async () => {
    // After Discard nothing is staged to be made: the live "To sort" Pavel picks is his answer.
    const ref = await laterLine({ discard: true })
    const toSort = liveToSort()
    await openLine(ref)
    dialog.change((d) => setTag(d, 'category', toSort))
    const edit = await dialog.keep()
    expect(edit.input.categories.map((c) => c.category_id)).toEqual([toSort])
    await h.store.keep(ref, edit, NO_ALSO)
    expect(h.lineOf(ref).missing).toEqual([])

    await openLine(ref)
    expect(dialog.draft.value!.category?.value).toBe(toSort)
    const again = await dialog.keep()
    expect(again.input.categories.map((c) => c.category_id)).toEqual([toSort])
  })
})
