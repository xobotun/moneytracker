import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { settle } from '@/components/tags/__tests__/dom'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { ShortId } from '@/db/shortId'
import type { MoneyLoverMode } from '@/import/types'
import { routes } from '@/router'
import { useImportStore } from '@/stores/importReview'
import { useAccountsStore } from '@/stores/accounts'
import { useTagsStore } from '@/stores/tags'
import { useTransactionsStore } from '@/stores/transactions'
import ImportView from '@/views/ImportView.vue'
import {
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// A page reload mid-review of a MoneyLover-only import (T24 fix round 1). A fresh Pinia (a new
// tab's stores) over the same databases, ImportView mounted as on a reload. Made-up rows.

let h: ImportHarness
let fresh: { pinia: Pinia; w: VueWrapper | null } | null = null
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(async () => {
  if (fresh) {
    fresh.w?.unmount()
    for (const s of [
      useImportStore(fresh.pinia),
      useTransactionsStore(fresh.pinia),
      useAccountsStore(fresh.pinia),
      useTagsStore(fresh.pinia),
    ])
      s.$dispose()
    fresh = null
  }
  setActivePinia(h.pinia)
  await teardownImportHarness(h)
})

const HEADER = 'ID,Note,Amount,Category,Account,Currency,Date,Event,Exclude Report'
const mlRow = (
  id: number,
  note: string,
  amount: string,
  cat: string,
  acc: string,
  date: string,
  cur = 'EUR',
) => `${id},${note},${amount},${cat},${acc},${cur},${date},,false`
const mlCsv = (...rows: string[]) => [HEADER, ...rows].join('\n') + '\n'
const partOf = (account: string, cur = 'EUR') => `moneylover-csv|${account}|${cur}|`
async function rules(...list: ImportRuleInput[]) {
  h.tick()
  const stamp = new Date().toISOString()
  await held.db!.transaction((tx) => held.importRules!.saveIn(tx, list, stamp))
}
const accountRule = (account: string, id: ShortId, mode: MoneyLoverMode) =>
  moneyLoverPartRule(partOf(account), { account_id: id, mode }, [])
const categoryRule = (name: string, id: ShortId): ImportRuleInput => ({
  source: 'moneylover-csv',
  account_id: null,
  pattern: { type: 'ml_category', name },
  outcome: { category_id: id },
})

const text = () => document.body.textContent?.replace(/\s+/g, ' ') ?? ''

/** A reload: a fresh Pinia and router, ImportView mounted, its load() settled. */
async function reload() {
  const pinia = createPinia()
  setActivePinia(pinia)
  fresh = { pinia, w: null }
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push('/import')
  await router.isReady()
  const w = mount(ImportView, {
    attachTo: document.body,
    global: {
      plugins: [pinia, router, [PrimeVue, { theme: { preset: Aura } }]],
      stubs: { TransactionDialog: true },
    },
  }) as VueWrapper
  fresh.w = w
  const store = useImportStore(pinia)
  await vi.waitFor(() => expect(store.loaded).toBe(true))
  await settle()
  return { w, store }
}

describe('ImportView after a reload of a MoneyLover-only review', () => {
  it('MLOVER-07.1 a reload with every line waiting for the bank statement still has the banner, which leads back to the review', async () => {
    await rules(
      accountRule('Main card', h.ids.revolut, 'augment'),
      categoryRule('Household', h.ids.household),
    )
    await h.drop(
      mlCsv(mlRow(1, 'Ink', '-7.00', 'Household', 'Main card', '02/11/2026')),
      'export-1.csv',
    )
    expect(h.store.foldedRefs.size).toBe(1)
    const { store } = await reload()
    expect(text()).toContain('An import is not finished')
    expect(text()).toContain('1 MoneyLover line waits for a bank statement')
    const cont = [...document.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Continue the review',
    )!
    cont.click()
    await settle()
    expect(text()).not.toContain('An import is not finished')
    expect(store.phase).not.toBe('empty')
    expect(text()).toContain('Waits for the bank')
  })

  it('MLOVER-02.2 a reload with the account pre-picked Ignore still leads back to the account question', async () => {
    await h.drop(
      mlCsv(mlRow(1, 'Khachapuri', '-20.00', 'Food', 'Tbilisi wallet', '02/11/2026', 'GEL')),
      'export-1.csv',
    )
    const { store } = await reload()
    expect(text()).toContain('1 MoneyLover line is in an ignored account')
    ;[...document.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Continue the review')!
      .click()
    await settle()
    expect(store.moneyloverParts).toHaveLength(1)
    expect(text()).toContain('1 MoneyLover account')
    expect(text()).toContain('Account ignored')
  })

  it('MLOVER-07.1 with lines waiting for the user, the banner counts them and says nothing of holds', async () => {
    await rules(
      accountRule('Wallet', h.ids.cash, 'add'),
      categoryRule('Household', h.ids.household),
    )
    await h.drop(
      mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')),
      'export-1.csv',
    )
    await reload()
    expect(text()).toContain('1 line')
    expect(text()).not.toContain('MoneyLover line waits for a bank statement')
  })
})
