import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as vh } from 'vue'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { button, pageText, settle } from '@/components/tags/__tests__/dom'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { ShortId } from '@/db/shortId'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import type { MoneyLoverMode, ReviewLine } from '@/import/types'
import { useImportStore } from '@/stores/importReview'
import ImportActionBar from '../ImportActionBar.vue'
import ImportDeviceFiles from '../ImportDeviceFiles.vue'
import { foldedRefsOf } from '../resume'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// Folded MoneyLover lines count as waiting nowhere (moneylover plan, Task 21; MLOVER-07.1): not
// in the action bar's note, nor in "Import all as is"'s question, nor in a device file's count of
// lines still in review. Every export, row and amount is made up.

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

/** "Wallet" adds to Cash (its Bus row is imported); "Main card" augments Revolut with no statement yet (its Bakery row waits folded). */
async function stage() {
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
  await h.drop(
    mlCsv(
      mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
      mlRow(2, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
    ),
    'moneylover.csv',
  )
}

const Page = defineComponent({
  setup() {
    const store = useImportStore()
    return () => (store.review === null ? null : vh(ImportActionBar, { review: store.review }))
  },
})
const bar = () => document.querySelector<HTMLElement>('[data-action-bar]')!

describe('foldedRefsOf', () => {
  it('MLOVER-07.1 gives the refs of the MoneyLover lines that wait quietly, and no other', async () => {
    await stage()
    const lines = h.store.review!.lines
    const folded = lines.filter((l: ReviewLine) => l.ml?.fold != null)
    expect(folded).toHaveLength(1)
    expect(foldedRefsOf(lines)).toEqual(new Set(folded.flatMap((l) => l.refs)))
    expect(foldedRefsOf([])).toEqual(new Set())
  })
})

describe('folded lines in the counts', () => {
  it('MLOVER-07.1 folded lines are not counted as waiting by the action bar or the device files', async () => {
    await stage()
    await h.mount(Page)
    // The folded Bakery line waits nowhere: "Import all as is" leaves nothing it would name.
    expect(bar().textContent!.replace(/\s+/g, ' ')).toContain(
      '“Import all as is” takes the 1 line that is complete and doesn’t wait',
    )
    expect(bar().textContent).not.toContain('stay here')
    ;[...bar().querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Import all as is')!
      .click()
    await settle()
    expect(document.querySelector('[data-import-all-question]')!.textContent).toBe(
      'Import 1 line as it is?',
    )
    button('Cancel').click()
    await settle()

    // The file imported and one line staged, which waits folded: no line still in review.
    await h.store.importAllAsIs()
    h.store.dismissResult()
    expect(h.store.moneyloverStaged).toHaveLength(1)
    await h.mount(ImportDeviceFiles, { props: { open: true } })
    expect(pageText()).toContain('Imported')
    expect(pageText()).not.toContain('still in review')
  })
})
