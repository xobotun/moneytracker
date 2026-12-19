import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as vh } from 'vue'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { settle } from '@/components/tags/__tests__/dom'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { UUID } from '@/db/uuid'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import type { MoneyLoverCompare as Entry, MoneyLoverOffer } from '@/import/moneylover/types'
import type { MoneyLoverMode } from '@/import/types'
import { useImportStore } from '@/stores/importReview'
import MoneyLoverCompare from '../MoneyLoverCompare.vue'
import ReviewList from '../ReviewList.vue'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// More of Task 21's panel and rows (MLOVER-06.7, 07.1, 07.3): equal and different
// values, other currencies, the folds' Unfold and Fold, a row held twice, and a bank-only review.
// Every value is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const textOf = (el: Element | null | undefined) =>
  el?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

const entry = (app: Partial<Entry['app']>, ml: Partial<Entry['moneylover'][number]>): Entry => ({
  transaction_id: 'row-1' as UUID,
  app: {
    categories: [h.ids.groceries],
    note: 'Kiosk',
    amount: moneyAmount(-1000, 2, 'EUR'),
    when: momentFromWallSeconds('2026-11-05', '18:00:00', 'Europe/Berlin'),
    ...app,
  },
  moneylover: [
    {
      ref: 'f:0',
      category: 'Groceries',
      note: 'Kiosk',
      amount: moneyAmount(-1000, 2, 'EUR'),
      date: '2026-11-05',
      ...ml,
    },
  ],
})
const offer = (label: string): MoneyLoverOffer => ({
  label,
  set: { category: true },
  refs: ['f:0'],
  chosen: false,
})

describe('MoneyLoverCompare, more', () => {
  it('MLOVER-06.7 shows both sides in full when they agree, and offers nothing', async () => {
    const w = await h.mount(MoneyLoverCompare, { props: { entries: [entry({}, {})], offers: [] } })
    const el = w.element as HTMLElement
    expect(el.querySelector('[data-ml-offers]')).toBeNull()
    expect(el.querySelectorAll('button')).toHaveLength(0)
    for (const side of ['[data-ml-app]', '[data-ml-moneylover]']) {
      const text = textOf(el.querySelector(side))
      expect(text).toContain('Kiosk')
      expect(text).toContain('5 Nov 2026')
    }
    expect(textOf(el.querySelector('[data-ml-app] [data-category]'))).toBe('Food › Groceries')
    expect(textOf(el.querySelector('[data-ml-moneylover] [data-category]'))).toBe('Groceries')
  })

  it('MLOVER-06.7 shows both sides and one Button per offer where they differ', async () => {
    const w = await h.mount(MoneyLoverCompare, {
      props: {
        entries: [entry({ note: 'Snack' }, { category: 'Eating out', note: 'Kiosk' })],
        offers: [offer('Use MoneyLover’s'), offer('Keep both')],
      },
    })
    const el = w.element as HTMLElement
    expect(textOf(el.querySelector('[data-ml-app] [data-note]'))).toBe('Snack')
    expect(textOf(el.querySelector('[data-ml-moneylover] [data-note]'))).toBe('Kiosk')
    expect(textOf(el.querySelector('[data-ml-moneylover] [data-category]'))).toBe('Eating out')
    expect([...el.querySelectorAll('[data-ml-offers] button')].map((b) => textOf(b))).toEqual([
      'Use MoneyLover’s',
      'Keep both',
    ])
  })

  it('MLOVER-06.7 writes an amount in another currency in that currency on each side', async () => {
    const w = await h.mount(MoneyLoverCompare, {
      props: {
        entries: [
          entry({ amount: moneyAmount(-1099, 2, 'USD') }, { amount: moneyAmount(-1000, 2, 'EUR') }),
        ],
        offers: [],
      },
    })
    const el = w.element as HTMLElement
    const app = textOf(el.querySelector('[data-ml-app] [data-amount-when]'))
    const ml = textOf(el.querySelector('[data-ml-moneylover] [data-amount-when]'))
    expect(app).toMatch(/10[.,]99/)
    expect(app).toMatch(/\$|USD/)
    expect(app).not.toMatch(/€|EUR/)
    expect(ml).toMatch(/10[.,]00/)
    expect(ml).toMatch(/€|EUR/)
    expect(ml).not.toMatch(/\$|USD/)
  })

  it('MLOVER-06.7 a day in MoneyLover that is not the app’s day shows as its own', async () => {
    const w = await h.mount(MoneyLoverCompare, {
      props: { entries: [entry({}, { date: '2026-11-06' })], offers: [] },
    })
    const el = w.element as HTMLElement
    expect(textOf(el.querySelector('[data-ml-app] [data-amount-when]'))).toContain('5 Nov 2026')
    expect(textOf(el.querySelector('[data-ml-moneylover] [data-amount-when]'))).toContain(
      '6 Nov 2026',
    )
  })
})

// --- the review list over real stores -----------------------------------------------------------

const Host = defineComponent({
  setup() {
    const store = useImportStore()
    return () => (store.review === null ? null : vh(ReviewList, { review: store.review }))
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
async function rules(...list: ImportRuleInput[]) {
  h.tick()
  const stamp = new Date().toISOString()
  await held.db!.transaction((tx) => held.importRules!.saveIn(tx, list, stamp))
}
const accountRule = (account: string, id: typeof h.ids.cash, mode: MoneyLoverMode) =>
  moneyLoverPartRule(`moneylover-csv|${account}|EUR|`, { account_id: id, mode }, [])
const categoryRule = (name: string, id: typeof h.ids.cash): ImportRuleInput => ({
  source: 'moneylover-csv',
  account_id: null,
  pattern: { type: 'ml_category', name },
  outcome: { category_id: id },
})
const foldEl = (fold: string) => document.querySelector<HTMLElement>(`[data-ml-fold="${fold}"]`)
const press = (root: Element, label: string) =>
  [...root.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label)!.click()

describe('MoneyLover rows in the review, more', () => {
  it('MLOVER-07.1 a fold’s Button names its target, toggles Unfold and Fold, and the count stays', async () => {
    await rules(
      accountRule('Main card', h.ids.revolut, 'augment'),
      categoryRule('Groceries', h.ids.groceries),
    )
    await h.drop(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Kiosk', '-10.00', 'Groceries', 'Main card', '05/11/2026'),
      ),
      'moneylover.csv',
    )
    await h.mount(Host)
    const fold = foldEl('waits_for_statement')!
    const button = () =>
      [...foldEl('waits_for_statement')!.querySelectorAll('button')].find((b) =>
        /fold/i.test(b.getAttribute('aria-label') ?? ''),
      )!
    expect(button().getAttribute('aria-label')).toBe('Unfold Waits for the bank’s statement')
    expect(button().getAttribute('aria-expanded')).toBe('false')
    expect(fold.getAttribute('aria-label')).toBe('Waits for the bank’s statement')
    press(fold, 'Unfold Waits for the bank’s statement')
    await settle()
    expect(button().getAttribute('aria-label')).toBe('Fold Waits for the bank’s statement')
    expect(button().getAttribute('aria-expanded')).toBe('true')
    expect(foldEl('waits_for_statement')!.querySelectorAll('[data-review-line]')).toHaveLength(2)
    press(foldEl('waits_for_statement')!, 'Fold Waits for the bank’s statement')
    await settle()
    expect(foldEl('waits_for_statement')!.querySelectorAll('[data-review-line]')).toHaveLength(0)
    expect(textOf(foldEl('waits_for_statement')!.querySelector('[data-fold-count]'))).toBe('2')
  })

  it('MLOVER-07.3 the Edit button of a create line names its row', async () => {
    await rules(
      accountRule('Wallet', h.ids.cash, 'add'),
      categoryRule('Groceries', h.ids.groceries),
    )
    await h.drop(
      mlCsv(mlRow(27, 'Market', '-15.00', 'Groceries', 'Wallet', '02/11/2026')),
      'moneylover.csv',
    )
    await h.mount(Host)
    for (const g of document.querySelectorAll('[data-review-group]'))
      [...g.querySelectorAll('button')]
        .find((b) => b.getAttribute('aria-label')?.startsWith('Unfold '))
        ?.click()
    await settle()
    const edit = document.querySelector<HTMLElement>('[data-ml-edit]')!
    expect(edit.getAttribute('aria-label')).toMatch(/^Edit .+/)
    expect(edit.getAttribute('aria-label')).not.toBe('Edit')
  })

  it('MLOVER-06.7 a row two MoneyLover lines hold is told so in words that fit a split and two rows', async () => {
    await rules(
      accountRule('Wallet', h.ids.cash, 'add'),
      categoryRule('Groceries', h.ids.groceries),
    )
    const csv = mlCsv(mlRow(27, 'Market', '-15.00', 'Groceries', 'Wallet', '02/11/2026'))
    await h.drop(csv, 'moneylover.csv')
    await h.store.importAllAsIs()
    h.store.dismissResult()
    // A sync between two devices left a second line holding the same row.
    const [recorded] = await held.importLines!.ofSource('moneylover-csv')
    expect(recorded).toBeDefined()
    await held.db!.run(
      `INSERT INTO import_lines (id, source, account_id, line_key, occurrence, line_at_utc, state,
         transaction_id, text_match, kind, raw, written, decision, created_at_utc, updated_at_utc)
       SELECT ?, source, account_id, line_key, 2, line_at_utc, state, transaction_id, text_match,
         kind, raw, written, decision, created_at_utc, updated_at_utc
       FROM import_lines WHERE id = ?`,
      ['00000000-0000-5000-8000-000000000001', recorded!.id],
    )
    h.tick()
    await h.drop(
      mlCsv(
        mlRow(27, 'Market', '-15.00', 'Groceries', 'Wallet', '02/11/2026'),
        mlRow(28, 'Kiosk', '-4.00', 'Groceries', 'Wallet', '03/11/2026'),
      ),
      'moneylover-again.csv',
    )
    await h.mount(Host)
    for (const g of document.querySelectorAll('[data-review-group]'))
      [...g.querySelectorAll('button')]
        .find((b) => b.getAttribute('aria-label')?.startsWith('Unfold '))
        ?.click()
    await settle()
    const text = textOf(document.body)
    expect(text).toContain('Two MoneyLover rows hold this row of yours')
    expect(text).toContain('a split that no longer adds up to it, or two rows on one purchase')
    expect(text).toContain('neither writes to it')
    expect(text).toContain(
      'Another MoneyLover row holds the same row of yours, so this one writes nothing.',
    )
  })
})

describe('a bank-only review', () => {
  it('MLOVER-07.1 draws no MoneyLover markup at all', async () => {
    await h.month()
    await h.mount(Host)
    expect(document.querySelector('[data-review-line]')).not.toBeNull()
    for (const sel of [
      '[data-ml-compare]',
      '[data-ml-compare-entry]',
      '[data-ml-offers]',
      '[data-ml-fold]',
      '[data-ml-edit]',
      '[data-fold-title]',
    ])
      expect(document.querySelector(sel), sel).toBeNull()
    expect(textOf(document.body)).not.toMatch(/MoneyLover|In the app/)
    expect(h.store.review!.lines.every((l) => l.ml === undefined)).toBe(true)
  })
})
