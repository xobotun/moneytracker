import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref, type EffectScope } from 'vue'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { settings } from '@/budgets/__tests__/fixtures'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  allOf,
  setupHarness,
  tagCondition,
  teardownHarness,
  type Harness,
} from '@/components/budgets/__tests__/harness'
import { formatMoney } from '@/format/currency'
import { setDescription, setOverride, setTag } from '@/transactions/draft'
import { useTransactionDialog, type DialogTarget } from '../useTransactionDialog'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The note of a spread purchase's edit over a real, loaded budget (PILE-08.9, PILE-08.11): the
// budgets store works out what the budget counts of the row before and after the edit.

let h: Harness
let scope: EffectScope
let dialog: ReturnType<typeof useTransactionDialog>
const target = ref<DialogTarget | null>(null)
let furniture: ShortId
let category: ShortId
let sofa: Transaction

beforeEach(async () => {
  h = await setupHarness()
  h.tick()
  category = (await held.tags!.create({ kind: 'category', name: 'Furniture' })).id
  h.tick()
  furniture = (
    await h.store.createBudget(
      { name: 'Furniture', colour: null, icon: null },
      settings({
        rule: allOf(tagCondition(category)),
        period_id: h.ids.month,
        limit: moneyAmount(20000, 2, 'EUR'),
      }),
      '2026-10-01',
    )
  ).id
  sofa = await h.expense(500, category, '2026-11-10', { description__user: 'sofa' })
  await h.store.spread(furniture, sofa, [200, 150, 150])
  target.value = null
  scope = effectScope()
  dialog = scope.run(() => useTransactionDialog(target, ref<ShortId | null>(null)))!
})
afterEach(async () => {
  scope.stop()
  await teardownHarness(h)
})

async function openSofa() {
  target.value = { mode: 'edit', id: sofa.id }
  await vi.waitFor(() => expect(dialog.draft.value).not.toBeNull())
  await vi.waitFor(() => expect(dialog.stored.value).not.toBeNull())
  // The spread budgets are read after the row.
  await vi.waitFor(() => expect(dialog.spreadNote.value ?? 'none').toBe('none'))
}

const REDO =
  "This purchase is spread over later periods of Furniture. After this change the spread no longer fits: use Redo the spread on its row on Furniture's page."

describe('a spread purchase edited over a real budget', () => {
  it('PILE-08.11 a date it is accounted for in another period gives the Redo note, in the same period none', async () => {
    await openSofa()
    dialog.change((d) => setOverride(d, '2026-11-25'))
    expect(dialog.spreadNote.value).toBeNull()
    dialog.change((d) => setOverride(d, '2026-12-03'))
    expect(dialog.spreadNote.value).toBe(REDO)
    dialog.change((d) => setOverride(d, null))
    expect(dialog.spreadNote.value).toBeNull()
  })

  it('PILE-08.11 a note edit of a purchase the budget no longer counts gives no note', async () => {
    await h.store.force(furniture, sofa.id, 'out')
    await vi.waitFor(() => expect(h.store.view(furniture)?.shown?.spent.value).toBe(0))
    await openSofa()
    dialog.change((d) => setDescription(d, 'a nice sofa'))
    expect(dialog.draft.value).not.toBeNull()
    expect(dialog.spreadNote.value).toBeNull()
    // Nor a day moved over the period's edge: the row is not on the budget's page to redo.
    dialog.change((d) => setOverride(d, '2026-12-03'))
    expect(dialog.spreadNote.value).toBeNull()
  })

  it('PILE-08.11 an edit that makes the budget stop counting the purchase says its moves can be removed on the budget page', async () => {
    await openSofa()
    const other = (await held.tags!.create({ kind: 'category', name: 'Garden' })).id
    await vi.waitFor(() => expect(dialog.draft.value).not.toBeNull())
    dialog.change((d) => setTag(d, 'category', other))
    expect(dialog.spreadNote.value).toBe(
      `After this change the purchase can no longer be spread in Furniture (${formatMoney(moneyAmount(30000, 2, 'EUR'))}), so the spread's moves there still borrow from later periods: remove them on Furniture's page, in the list of moves.`,
    )
  })

  it('PILE-08.11 moves in two currencies are written out per currency and never break the note', async () => {
    // Furniture's currency changed meanwhile and one move was edited in the moves list.
    await h.repos.moves.create([
      {
        made_on: '2026-11-14',
        from_budget_id: furniture,
        from_date: '2026-12-16',
        to_budget_id: furniture,
        to_date: '2026-11-10',
        amount: moneyAmount(10000, 2, 'USD'),
        note: 'Spread: sofa',
        spread_of: sofa.id,
      },
    ])
    await h.store.load()
    await openSofa()
    const other = (await held.tags!.create({ kind: 'category', name: 'Garden' })).id
    dialog.change((d) => setTag(d, 'category', other))
    expect(dialog.spreadNote.value).toContain(
      `Furniture (${formatMoney(moneyAmount(30000, 2, 'EUR'))} and ${formatMoney(moneyAmount(10000, 2, 'USD'))})`,
    )
  })
})
