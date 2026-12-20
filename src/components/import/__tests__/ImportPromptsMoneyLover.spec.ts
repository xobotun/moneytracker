import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as vh } from 'vue'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { pageText, settle } from '@/components/tags/__tests__/dom'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import { useImportStore } from '@/stores/importReview'
import ImportPrompts from '../ImportPrompts.vue'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The MoneyLover category question (moneylover plan, Task 23). Every export and amount is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const Host = defineComponent({
  setup() {
    const store = useImportStore()
    return () => vh(ImportPrompts, { prompts: store.prompts })
  },
})

const HEADER = 'ID,Note,Amount,Category,Account,Currency,Date,Event,Exclude Report'
const mlRow = (
  id: number,
  note: string,
  amount: string,
  category: string,
  date: string,
  account = 'Main card',
) => `${id},${note},${amount},${category},${account},EUR,${date},,false`
const csv = (...rows: string[]) => [HEADER, ...rows].join('\n') + '\n'

async function rules(...list: ImportRuleInput[]) {
  h.tick()
  await held.db!.transaction((tx) => held.importRules!.saveIn(tx, list, new Date().toISOString()))
}
/** "Main card" augments Revolut's rows; "Wallet" adds its rows to Cash. */
const accounts = () => [
  moneyLoverPartRule(
    'moneylover-csv|Main card|EUR|',
    { account_id: h.ids.revolut, mode: 'augment' },
    [],
  ),
  moneyLoverPartRule('moneylover-csv|Wallet|EUR|', { account_id: h.ids.cash, mode: 'add' }, []),
]
const rowsOf = () => [...document.querySelectorAll<HTMLElement>('[data-ml-category]')]
const buttonIn = (root: Element, label: string) =>
  [...root.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label || b.getAttribute('aria-label')?.startsWith(label),
  )

/** The rules the review holds: the staged ones, which the next Import saves. */
const stagedRules = async () => (await held.staging!.value<ImportRuleInput[]>('rules')) ?? []
describe('the MoneyLover category question', () => {
  it('MLOVER-09.1 each MoneyLover category is asked once, its suggestion drawn derived', async () => {
    await rules(...accounts())
    // Three Cash rows of his, each matched one to one by a MoneyLover row of "Shopping": the
    // suggestion; two more "Shopping" rows add rows, so the category is asked (once).
    for (const day of [1, 2, 3])
      await h.typed(-1000 - day, `2026-11-0${day} 09:00:00`, h.ids.groceries)
    await h.drop(
      csv(
        mlRow(1, 'A', '-10.01', 'Shopping', '01/11/2026'),
        mlRow(2, 'B', '-10.02', 'Shopping', '02/11/2026'),
        mlRow(3, 'C', '-10.03', 'Shopping', '03/11/2026'),
        mlRow(4, 'D', '-4.00', 'Shopping', '05/11/2026', 'Wallet'),
        mlRow(5, 'E', '-5.00', 'Shopping', '06/11/2026', 'Wallet'),
      ),
      'moneylover.csv',
    )
    await h.mount(Host)
    expect(pageText()).toContain('MoneyLover categories')
    expect(rowsOf()).toHaveLength(1)
    expect(rowsOf()[0]!.textContent).toContain('Which category is MoneyLover\'s "Shopping"?')
    expect(h.store.mlCategorySuggestions.get('Shopping')).toBe(h.ids.groceries)
    const button = buttonIn(rowsOf()[0]!, 'Confirm')!
    expect(button.className).toContain('opacity-80')
    expect(
      rowsOf()[0]!.querySelector('[title]')?.getAttribute('title') ?? rowsOf()[0]!.innerHTML,
    ).toContain('Most of your matched rows use Groceries')
    // Not answered yet: no rule counts.
    expect(h.store.prompts.some((p) => p.kind === 'ml_category')).toBe(true)
  })

  it('MLOVER-09.1 a confirmed suggestion answers it', async () => {
    await rules(...accounts())
    for (const day of [1, 2, 3])
      await h.typed(-1000 - day, `2026-11-0${day} 09:00:00`, h.ids.groceries)
    await h.drop(
      csv(
        mlRow(1, 'A', '-10.01', 'Shopping', '01/11/2026'),
        mlRow(2, 'B', '-10.02', 'Shopping', '02/11/2026'),
        mlRow(3, 'C', '-10.03', 'Shopping', '03/11/2026'),
        mlRow(4, 'D', '-4.00', 'Shopping', '05/11/2026', 'Wallet'),
      ),
      'moneylover.csv',
    )
    await h.mount(Host)
    buttonIn(rowsOf()[0]!, 'Confirm')!.click()
    await settle()
    await settle()
    expect(h.store.prompts.some((p) => p.kind === 'ml_category')).toBe(false)
    expect(rowsOf()).toHaveLength(0)
    const rule = (await stagedRules()).find((r) => r.pattern.type === 'ml_category')
    // promptRule's ml_category branch: the rule names the MoneyLover category and the app's.
    expect(rule?.pattern).toEqual({ type: 'ml_category', name: 'Shopping' })
    expect(rule?.outcome).toEqual({ category_id: h.ids.groceries })
  })

  it('MLOVER-09.1 No category is offered for a learned transfer category only', async () => {
    await rules(...accounts())
    await h.drop(
      csv(
        mlRow(1, 'Send to Wallet', '-50.00', 'Money out', '04/11/2026'),
        mlRow(2, 'Received from Main card', '50.00', 'Money in', '04/11/2026', 'Wallet'),
        mlRow(3, 'Pizza', '-9.00', 'Eating out', '05/11/2026', 'Wallet'),
      ),
      'moneylover.csv',
    )
    // The review itself asks no transfer category; the question is shown for both kinds here.
    const Both = defineComponent({
      setup: () => () =>
        vh(ImportPrompts, {
          prompts: [
            { kind: 'ml_category', name: 'Money out' },
            { kind: 'ml_category', name: 'Eating out' },
          ],
        }),
    })
    await h.mount(Both)
    const byName = (name: string) => rowsOf().find((r) => r.textContent!.includes(`"${name}"`))
    const transfers = ['Money out']
    expect([...h.store.mlTransferCategories]).toContain('Money out')
    expect(h.store.mlTransferCategories.has('Eating out')).toBe(false)
    for (const name of transfers) expect(buttonIn(byName(name)!, 'No category'), name).toBeDefined()
    const plain = byName('Eating out')!
    expect(plain).toBeDefined()
    expect(buttonIn(plain, 'No category')).toBeUndefined()
    // Answered "No category": the question goes and a rule with no category is staged.
    buttonIn(byName(transfers[0]!)!, 'No category')!.click()
    await settle()
    await settle()
    const rule = (await stagedRules()).find(
      (r) => r.pattern.type === 'ml_category' && r.pattern.name === transfers[0],
    )
    expect(rule?.outcome).toEqual({})
  })
})
