import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as vh } from 'vue'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import { useImportStore } from '@/stores/importReview'
import ImportActionBar from '../ImportActionBar.vue'
import ReviewList from '../ReviewList.vue'
import MoneyLoverCompare from '../MoneyLoverCompare.vue'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { UUID } from '@/db/uuid'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// A MoneyLover skip (an "Adjust Balance" row) sits under New but writes nothing: the group's
// words and the bar's counts say so (moneylover plan, Task 21, review M1, M2). Made-up values.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const HEADER = 'ID,Note,Amount,Category,Account,Currency,Date,Event,Exclude Report'
const Page = defineComponent({
  setup() {
    const store = useImportStore()
    return () =>
      store.review === null
        ? null
        : vh('div', [
            vh(ReviewList, { review: store.review }),
            vh(ImportActionBar, { review: store.review }),
          ])
  },
})

describe('MoneyLover skips under New', () => {
  it('MLOVER-07.3 a skipped balance adjustment is not worded or counted as a new transaction', async () => {
    h.tick()
    const rule: ImportRuleInput = {
      ...moneyLoverPartRule(
        'moneylover-csv|Wallet|EUR|',
        { account_id: h.ids.cash, mode: 'add' },
        [],
      ),
    }
    const cat: ImportRuleInput = {
      source: 'moneylover-csv',
      account_id: null,
      pattern: { type: 'ml_category', name: 'Gifts' },
      outcome: { category_id: h.ids.household },
    }
    await held.db!.transaction((tx) =>
      held.importRules!.saveIn(tx, [rule, cat], new Date().toISOString()),
    )
    await h.drop(
      [
        HEADER,
        '1,Flowers,-6.00,Gifts,Wallet,EUR,05/11/2026,,false',
        '2,Adjust Balance,2.00,Fees,Wallet,EUR,05/11/2026,,true',
      ].join('\n') + '\n',
      'moneylover.csv',
    )
    await h.store.setTicked(
      h.store.review!.lines.flatMap((l) => l.refs),
      true,
    )
    await h.mount(Page)
    const skip = h.store.review!.lines.find((l) => l.ml?.outcome?.kind === 'skip')!
    expect(skip.group).toBe('new')
    const about = document.querySelector('[data-review-group="new"] [data-group-about]')!
    expect(about.textContent).toContain('1 of them are MoneyLover’s own balance adjustments')
    const bar = document.querySelector('[data-action-bar]')!.textContent!
    expect(bar).toContain('1 new, 1 MoneyLover line ignored')
  })

  it('MLOVER-06.7 an offer’s aria-label names its target', async () => {
    const w = await h.mount(MoneyLoverCompare, {
      props: {
        entries: [
          {
            transaction_id: 'r' as UUID,
            app: {
              categories: [],
              note: null,
              amount: moneyAmount(-600, 2, 'EUR'),
              when: momentFromWallSeconds('2026-11-05', '12:00:00', 'Europe/Berlin'),
            },
            moneylover: [
              {
                ref: 'f:0',
                category: 'Gifts',
                note: 'Flowers',
                amount: moneyAmount(-600, 2, 'EUR'),
                date: '2026-11-05',
              },
            ],
          },
        ],
        offers: [
          { label: 'Use MoneyLover’s', set: { note: 'moneylover' }, refs: ['f:0'], chosen: false },
        ],
      },
    })
    expect(w.element.querySelector('[data-ml-offers] button')!.getAttribute('aria-label')).toBe(
      'Use MoneyLover’s for Flowers',
    )
  })
})
