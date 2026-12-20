import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { settle } from '@/components/tags/__tests__/dom'
import { momentAt } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { ShortId } from '@/db/shortId'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import type { CommitResult, MoneyLoverMode } from '@/import/types'
import type { ImportResultView } from '@/stores/importReview'
import ImportResult from '../ImportResult.vue'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The result over a MoneyLover Import (moneylover plan, Task 25). Every export and amount is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const HEADER = 'ID,Note,Amount,Category,Account,Currency,Date,Event,Exclude Report'
const mlRow = (
  id: number,
  note: string,
  amount: string,
  category: string,
  account: string,
  date: string,
) => `${id},${note},${amount},${category},${account},EUR,${date},,false`
const mlCsv = (...rows: string[]) => [HEADER, ...rows].join('\n') + '\n'
const accountRule = (account: string, id: ShortId, mode: MoneyLoverMode) =>
  moneyLoverPartRule(`moneylover-csv|${account}|EUR|`, { account_id: id, mode }, [])
const categoryRule = (name: string, id: ShortId): ImportRuleInput => ({
  source: 'moneylover-csv',
  account_id: null,
  pattern: { type: 'ml_category', name },
  outcome: { category_id: id },
})
const text = (el: Element) => el.textContent?.replace(/\s+/g, ' ').trim() ?? ''

function summary(over: Partial<CommitResult> = {}): CommitResult {
  return {
    stamp: 'stamp-1',
    lines: 2,
    files: 1,
    created: 2,
    pairs: 0,
    added: 0,
    added_total: 0,
    added_parts: 0,
    added_time: 0,
    completed: 0,
    ignored: 0,
    not_again: 0,
    still_waiting: 0,
    after: [],
    ...over,
  }
}
const offer = () => ({
  account_id: h.ids.cash,
  amount: moneyAmount(4210, 2, 'EUR'),
  at: momentAt(new Date('2026-11-12T10:00:00.000Z'), 'Europe/Berlin'),
})

describe('ImportResult over a MoneyLover Import', () => {
  it('MLOVER-08.1 a skipped adjustment on an Add account offers one correction', async () => {
    const result = summary({ ml_corrections: [offer()] })
    h.store.result = result as ImportResultView
    const spy = vi.spyOn(h.store, 'correctToMoneyLover').mockImplementation(async (id) => {
      const shown = h.store.result!
      h.store.result = {
        ...shown,
        ml_corrections: shown.ml_corrections!.map((c) =>
          c.account_id === id ? { ...c, done: true as const } : c,
        ),
      }
    })
    const w = await h.mount(ImportResult, { props: { result } })
    await settle()
    const buttons = w.findAll('[data-ml-correction] button')
    expect(buttons).toHaveLength(1)
    expect(text(buttons[0]!.element)).toMatch(
      /^Set Cash EUR to .*42\.10.* at 12 Nov 2026, as in MoneyLover$/,
    )
    await buttons[0]!.trigger('click')
    await settle()
    expect(spy).toHaveBeenCalledWith(h.ids.cash)
    expect(w.findAll('[data-ml-correction] button')).toHaveLength(0)
    expect(text(w.find('[data-ml-correction-done]').element)).toMatch(
      /^✓ Cash EUR set to .*42\.10.* at 12 Nov 2026, as in MoneyLover$/,
    )
  })

  it('MLOVER-08.1 none is offered when the result names none', async () => {
    const result = summary()
    h.store.result = result as ImportResultView
    const w = await h.mount(ImportResult, { props: { result } })
    await settle()
    expect(w.find('[data-ml-corrections]').exists()).toBe(false)
    expect(w.text()).not.toContain('as in MoneyLover')
  })

  it('MLOVER-03.4 the result words the rows a MoneyLover Import deleted', async () => {
    const result = summary({ deleted: 2 })
    const w = await h.mount(ImportResult, { props: { result } })
    expect(w.text()).toContain('2 rows deleted that are no longer in MoneyLover')
  })

  it('MLOVER-05.1 MLOVER-06.6 the result words MoneyLover’s notes and categories on his rows as MoneyLover’s, never the bank’s data or a fee', async () => {
    const one = await h.mount(ImportResult, {
      props: { result: summary({ created: 0, ml_added: 1, ml_added_parts: 1, ml_matched: 0 }) },
    })
    expect(text(one.element)).toContain(
      "1 row you have got MoneyLover's note or category; its categories changed",
    )
    expect(text(one.element)).not.toContain('fee became a part')
    expect(text(one.element)).not.toContain("the bank's data")
    one.unmount()
    const two = await h.mount(ImportResult, {
      props: { result: summary({ created: 0, ml_added: 2, ml_added_parts: 2, ml_matched: 3 }) },
    })
    expect(text(two.element)).toContain(
      "2 rows you have got MoneyLover's note or category; on both the categories changed",
    )
    expect(text(two.element)).toContain(
      '3 MoneyLover rows matched rows you have, with nothing to write',
    )
    expect(text(two.element)).not.toContain('fee became a part')
  })

  it('MLOVER-07.1 the result counts no folded line as still staged', async () => {
    h.tick()
    const stamp = new Date().toISOString()
    await held.db!.transaction((tx) =>
      held.importRules!.saveIn(
        tx,
        [
          accountRule('Wallet', h.ids.cash, 'add'),
          accountRule('Main card', h.ids.revolut, 'augment'),
          categoryRule('Groceries', h.ids.groceries),
          categoryRule('Household', h.ids.household),
        ],
        stamp,
      ),
    )
    // Bakery is on an Augment account with no statement yet: it waits folded, and stays staged.
    await h.drop(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
      ),
      'moneylover.csv',
    )
    h.tick()
    const result = await h.store.importSelected()
    // Bakery stays staged, folded; the store's count leaves it out and the page counts nothing more.
    expect(h.store.moneyloverStaged).toHaveLength(1)
    expect(result.still_waiting).toBe(0)
    const w = await h.mount(ImportResult, { props: { result } })
    await settle()
    expect(w.text()).not.toContain('still wait')
    expect(w.text()).not.toContain('that wait')
  })
})
