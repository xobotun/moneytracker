import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as vh } from 'vue'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { pageText, settle } from '@/components/tags/__tests__/dom'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { ShortId } from '@/db/shortId'
import type { MoneyLoverLineView } from '@/import/moneylover/types'
import type { MoneyLoverMode, ReviewLine } from '@/import/types'
import { useImportStore } from '@/stores/importReview'
import ReviewList from '../ReviewList.vue'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The review's rows over a MoneyLover export (moneylover plan, Task 21): both apps side by side
// under each line, the folds and Edit. The household is the harness's; every export, row and
// amount is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const Host = defineComponent({
  emits: ['open'],
  setup(_, { emit }) {
    const store = useImportStore()
    return () =>
      store.review === null
        ? null
        : vh(ReviewList, { review: store.review, onOpen: (ref: string) => emit('open', ref) })
  },
})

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
const partOf = (account: string) => `moneylover-csv|${account}|EUR|`

async function rules(...list: ImportRuleInput[]) {
  h.tick()
  const stamp = new Date().toISOString()
  await held.db!.transaction((tx) => held.importRules!.saveIn(tx, list, stamp))
}
const accountRule = (account: string, id: ShortId, mode: MoneyLoverMode) =>
  moneyLoverPartRule(partOf(account), { account_id: id, mode }, [])
const categoryRule = (name: string, id: ShortId | null): ImportRuleInput => ({
  source: 'moneylover-csv',
  account_id: null,
  pattern: { type: 'ml_category', name },
  outcome: id === null ? {} : { category_id: id },
})

type MlLine = ReviewLine & { ml: MoneyLoverLineView }
const mlLines = () => (h.store.review?.lines ?? []).filter((l): l is MlLine => l.ml !== undefined)
const mlLine = (note: string): MlLine => {
  const staged = h.store.moneyloverStaged.find((l) => l.line.text === note)!
  return mlLines().find((l) => l.refs.includes(staged.ref))!
}
const rowOf = (ref: string) =>
  document.querySelector<HTMLElement>(`[data-review-line][data-ref="${ref}"]`)
const buttonIn = (root: Element, text: string) =>
  [...root.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text,
  )
const foldEl = (fold: string) => document.querySelector<HTMLElement>(`[data-ml-fold="${fold}"]`)
/** Opens every group the list shows folded (Adds, Seen, Dropped start closed). */
async function unfoldGroups(): Promise<void> {
  for (const group of document.querySelectorAll('[data-review-group]')) {
    const open = [...group.querySelectorAll('button')].find((b) =>
      b.getAttribute('aria-label')?.startsWith('Unfold '),
    )
    open?.click()
  }
  await settle()
}
const textOf = (el: Element | null | undefined) =>
  el?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

describe('MoneyLover lines in the review', () => {
  it('MLOVER-06.7 both apps’ category and note show side by side on a one-to-one match, also when they agree', async () => {
    await rules(
      accountRule('Main card', h.ids.revolut, 'augment'),
      categoryRule('Groceries', h.ids.groceries),
      categoryRule('Household', h.ids.household),
    )
    // Disagree: his Household / "Bread and milk" against MoneyLover's Groceries / "Bakery".
    await h.typed(-1240, '2026-11-03 18:00:00', h.ids.household, {
      description__user: 'Bread and milk',
    })
    // Agree: his Groceries / "Kiosk" against MoneyLover's Groceries / "Kiosk".
    await h.typed(-1000, '2026-11-05 18:00:00', h.ids.groceries, { description__user: 'Kiosk' })
    await h.drop(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Kiosk', '-10.00', 'Groceries', 'Main card', '05/11/2026'),
      ),
      'moneylover.csv',
    )
    await h.mount(Host)
    await unfoldGroups()
    for (const [note, mine, mineNote, theirs, theirNote] of [
      ['Bakery', 'Household', 'Bread and milk', 'Groceries', 'Bakery'],
      ['Kiosk', 'Food › Groceries', 'Kiosk', 'Groceries', 'Kiosk'],
    ] as const) {
      const line = mlLine(note)
      expect(line.ml.compare).toHaveLength(1)
      const el = rowOf(line.ref)!.querySelector('[data-ml-compare]')!
      const app = el.querySelector('[data-ml-app]')!
      const ml = el.querySelector('[data-ml-moneylover]')!
      expect(textOf(app)).toContain('In the app')
      expect(textOf(ml)).toContain('In MoneyLover')
      expect(textOf(app.querySelector('[data-category]'))).toBe(mine)
      expect(textOf(app.querySelector('[data-note]'))).toBe(mineNote)
      expect(textOf(ml.querySelector('[data-category]'))).toBe(theirs)
      expect(textOf(ml.querySelector('[data-note]'))).toBe(theirNote)
    }
  })

  it('MLOVER-06.7 a split shows each MoneyLover row beside the row’s parts', async () => {
    await rules(
      accountRule('Main card', h.ids.revolut, 'augment'),
      categoryRule('Household', h.ids.household),
      categoryRule('Garden', h.ids.groceries),
    )
    const amount = (cents: number) => ({ value: cents, scale: 2, currency: 'EUR' })
    await h.typed(-3000, '2026-11-07 18:00:00', h.ids.household, {
      amount__from: amount(3000),
      amount__to: amount(3000),
      categories: [
        { category_id: h.ids.household, amount__from: amount(1800), amount__to: amount(1800) },
        { category_id: h.ids.groceries, amount__from: amount(1200), amount__to: amount(1200) },
      ],
    })
    await h.drop(
      mlCsv(
        mlRow(10, 'Garden centre', '-18.00', 'Household', 'Main card', '07/11/2026'),
        mlRow(11, 'Garden centre', '-12.00', 'Garden', 'Main card', '07/11/2026'),
      ),
      'moneylover.csv',
    )
    await h.mount(Host)
    await unfoldGroups()
    const line = mlLines().find((l) => l.ml.compare.some((c) => c.moneylover.length === 2))!
    expect(line).toBeDefined()
    const el = rowOf(line.ref)!.querySelector('[data-ml-compare]')!
    expect(el.querySelectorAll('[data-ml-row]')).toHaveLength(2)
    expect(
      [...el.querySelectorAll('[data-ml-moneylover] [data-category]')].map((e) => textOf(e)),
    ).toEqual(['Household', 'Garden'])
    expect(
      [...el.querySelectorAll('[data-ml-app] [data-category] span')].map((e) => textOf(e)),
    ).toEqual(['Household', 'Food › Groceries'])
  })

  it('MLOVER-05.1 Adds to your row of MoneyLover lines words MoneyLover’s note and categories, never the bank’s data or a fee part', async () => {
    await rules(
      accountRule('Main card', h.ids.revolut, 'augment'),
      categoryRule('Household', h.ids.household),
      categoryRule('Garden', h.ids.groceries),
    )
    const x = await h.typed(-3000, '2026-11-07 18:00:00', h.ids.household)
    await h.drop(
      mlCsv(
        mlRow(10, 'Pots', '-18.00', 'Household', 'Main card', '07/11/2026'),
        mlRow(11, 'Seeds', '-12.00', 'Garden', 'Main card', '07/11/2026'),
      ),
      'moneylover.csv',
    )
    const refs = mlLines().flatMap((l) => l.refs)
    for (const ref of refs)
      await h.store.decide(ref, { kind: 'add', transaction_id: x.id, use_bank_amount: false })
    expect(mlLine('Pots').group).toBe('adds')
    await h.mount(Host)
    const adds = document.querySelector('[data-review-group="adds"]')!
    expect(textOf(adds)).toContain(
      'Each is a row you have: its MoneyLover row adds its note or category to it; its categories change.',
    )
    expect(textOf(adds)).not.toContain('fee')
    expect(textOf(adds)).not.toContain('bank’s data')
  })

  it('MLOVER-06.7 a covers line shows one comparison per covered row', async () => {
    await rules(
      accountRule('Main card', h.ids.revolut, 'augment'),
      categoryRule('Transport', h.ids.household),
    )
    await h.typed(-1800, '2026-11-08 18:00:00', h.ids.household, { description__user: 'Taxi out' })
    await h.typed(-1200, '2026-11-08 19:00:00', h.ids.household, { description__user: 'Taxi back' })
    await h.drop(
      mlCsv(mlRow(8, 'Taxi to the airport', '-30.00', 'Transport', 'Main card', '08/11/2026')),
      'moneylover.csv',
    )
    await h.mount(Host)
    await unfoldGroups()
    const line = mlLine('Taxi to the airport')
    expect(line.ml.compare).toHaveLength(2)
    const el = rowOf(line.ref)!.querySelector('[data-ml-compare]')!
    expect(el.querySelectorAll('[data-ml-compare-entry]')).toHaveLength(2)
    expect(textOf(el)).toContain('Taxi out')
    expect(textOf(el)).toContain('Taxi back')
  })

  it('MLOVER-02.3 an ignored account’s lines are folded', async () => {
    await rules({
      ...accountRule('Main card', h.ids.revolut, 'augment'),
      outcome: { ignore: true },
    } as ImportRuleInput)
    await h.drop(
      mlCsv(mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')),
      'moneylover.csv',
    )
    await h.mount(Host)
    const line = mlLine('Bakery')
    expect(line.ml.fold).toBe('account_ignored')
    const fold = foldEl('account_ignored')!
    expect(textOf(fold.querySelector('[data-fold-title]'))).toBe('Account ignored')
    expect(textOf(fold.querySelector('[data-fold-count]'))).toBe('1')
    expect(rowOf(line.ref)).toBeNull()
    buttonIn(fold, 'Unfold Account ignored')!.click()
    await settle()
    expect(rowOf(line.ref)).not.toBeNull()
  })

  it('MLOVER-07.1 lines waiting for the bank’s statement are folded with their count, outside the Waits count', async () => {
    await rules(
      accountRule('Main card', h.ids.revolut, 'augment'),
      categoryRule('Groceries', h.ids.groceries),
      categoryRule('Eating out', h.ids.household),
    )
    // An account with no statement line yet: every unmatched row waits quietly. One row does
    // not (an Add account's) so the Waits group keeps a line of its own.
    await h.drop(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Dinner', '-25.00', 'Eating out', 'Main card', '04/11/2026'),
      ),
      'moneylover.csv',
    )
    await h.mount(Host)
    const folded = mlLines().filter((l) => l.ml.fold === 'waits_for_statement')
    expect(folded).toHaveLength(2)
    const fold = foldEl('waits_for_statement')!
    expect(textOf(fold.querySelector('[data-fold-title]'))).toBe('Waits for the bank’s statement')
    expect(textOf(fold.querySelector('[data-fold-count]'))).toBe('2')
    // Collapsed by default, opened by a Button.
    expect(fold.querySelectorAll('[data-review-line]')).toHaveLength(0)
    const open = buttonIn(fold, 'Unfold Waits for the bank’s statement')!
    expect(open.getAttribute('aria-expanded')).toBe('false')
    open.click()
    await settle()
    expect(foldEl('waits_for_statement')!.querySelectorAll('[data-review-line]')).toHaveLength(2)
    // The Waits group and the filter do not count them.
    expect(document.querySelector('[data-review-group="waits"]')).toBeNull()
    expect(pageText()).not.toContain('Waits for you 2')
  })

  it('MLOVER-07.3 Edit is offered on a create line only', async () => {
    await rules(
      accountRule('Wallet', h.ids.cash, 'add'),
      accountRule('Main card', h.ids.revolut, 'augment'),
      categoryRule('Groceries', h.ids.groceries),
    )
    const typed = await h.typed(-1240, '2026-11-03 18:00:00', h.ids.groceries)
    expect(typed.id).toBeDefined()
    await h.drop(
      mlCsv(
        mlRow(27, 'Market', '-15.00', 'Groceries', 'Wallet', '02/11/2026'),
        mlRow(23, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
      ),
      'moneylover.csv',
    )
    await h.mount(Host)
    await unfoldGroups()
    const create = mlLine('Market')
    const augment = mlLine('Bakery')
    expect(create.ml.outcome?.kind).toBe('create')
    expect(augment.ml.outcome?.kind).toBe('augment')
    expect(rowOf(create.ref)!.querySelector('[data-ml-edit]')).not.toBeNull()
    expect(rowOf(augment.ref)!.querySelector('[data-ml-edit]')).toBeNull()
    // No Split up on any MoneyLover line.
    expect(buttonIn(rowOf(create.ref)!, 'Split up')).toBeUndefined()
  })
})
