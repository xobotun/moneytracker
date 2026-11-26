import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import type { Database } from '@/db/Database'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import type { Total } from '@/aggregation/types'
import { setBudgetRepositories } from '@/budgets/init'
import { createSqliteBudgetRepositories } from '@/db/repositories/budgets'
import type { BudgetImpact, TagEdit } from '@/budgets/tagHistory'
import type { PeriodRange } from '@/budgets/types'
import { CALENDAR_MONTH, EUR, settings, tagRule } from '@/budgets/__tests__/fixtures'
import { periodLabel } from '@/components/budgets/periodLabel'
import { formatApprox, formatMoney } from '@/format/currency'
import { useAccountsStore } from '@/stores/accounts'
import { useBudgetsStore } from '@/stores/budgets'
import { useTagsStore } from '@/stores/tags'
import { useTransactionsStore } from '@/stores/transactions'
import TagHistoryDialog from '../TagHistoryDialog.vue'
import { button, input, pageText, settle, stubBrowser, type } from './dom'

// The budgets store over an in-memory database and the SQLite budget
// repositories over it: the dialog names the budgets as the store has them.
let tagsRepo: TagsRepository
let detailsRepo: TagDetailsRepository
let accountsRepo: AccountsRepository
let groupingsRepo: AccountGroupingsRepository
let transactionsRepo: TransactionsRepository
let appliedRepo: AppliedRatesRepository
vi.mock('@/db/init', () => ({
  getTagsRepository: () => tagsRepo,
  getTagDetailsRepository: () => detailsRepo,
  getAccountsRepository: () => accountsRepo,
  getAccountGroupingsRepository: () => groupingsRepo,
  getTransactionsRepository: () => transactionsRepo,
  getAppliedRatesRepository: () => appliedRepo,
  getRateService: () => ({ ensureMany: async () => 0 }),
}))

const total = (units: number): Total => ({
  value: units,
  exact: EUR(units),
  relation: '≈',
  missing_rates: [],
})

const month = (start: string, end: string): PeriodRange => ({
  start,
  end,
  cut_short: false,
  full_days: 31,
  estimated: false,
})

describe('TagHistoryDialog', () => {
  let db: Database
  let pinia: Pinia
  let wrapper: VueWrapper | null = null
  let coffee: ShortId
  let leisure: ShortId
  let foodBudget: ShortId
  let leisureBudget: ShortId

  beforeAll(stubBrowser)

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 14, 12, 0, 0))
    pinia = createPinia()
    setActivePinia(pinia)
    db = await newMigratedDb()
    tagsRepo = new TagsRepository(db)
    detailsRepo = new TagDetailsRepository(db)
    accountsRepo = new AccountsRepository(db)
    groupingsRepo = new AccountGroupingsRepository(db)
    transactionsRepo = new TransactionsRepository(db)
    appliedRepo = new AppliedRatesRepository(db)
    const repos = createSqliteBudgetRepositories(db, () => new Date())
    setBudgetRepositories(repos)

    const food = (await tagsRepo.create({ kind: 'category', name: 'Food' })).id
    coffee = (await tagsRepo.create({ kind: 'category', name: 'Coffee', parent_id: food })).id
    leisure = (await tagsRepo.create({ kind: 'category', name: 'Leisure' })).id
    const period = (await repos.periods.create('Calendar month', '2020-01-01', CALENDAR_MONTH)).id
    const budget = async (name: string, tag: ShortId) =>
      (
        await repos.budgets.create(
          { name, colour: null, icon: null },
          '2026-01-01',
          settings({ rule: tagRule(tag), period_id: period }),
        )
      ).id
    foodBudget = await budget('Food', food)
    leisureBudget = await budget('Leisure', leisure)
    await useBudgetsStore().load()
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    const budgets = useBudgetsStore()
    for (const s of [budgets, useTransactionsStore(), useAccountsStore(), useTagsStore()])
      s.$dispose()
    await new Promise((resolve) => setTimeout(resolve, 10))
    await budgets.whenCountsWritten()
    vi.useRealTimers()
    setBudgetRepositories(null)
    await db.close()
  })

  async function open(impacts: BudgetImpact[], edit?: TagEdit) {
    wrapper = mount(TagHistoryDialog, {
      attachTo: document.body,
      props: {
        edit: edit ?? { kind: 'move', id: coffee, parent_id: leisure },
        impacts,
        visible: true,
      },
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    await settle()
    return wrapper
  }

  const impacts = (): BudgetImpact[] => [
    {
      budget_id: foodBudget,
      periods: [
        {
          period: month('2026-10-01', '2026-10-31'),
          currency: 'EUR',
          before: total(55),
          after: total(50),
        },
        {
          period: month('2026-09-01', '2026-09-30'),
          currency: 'EUR',
          before: total(12),
          after: total(7),
        },
        {
          period: month('2026-08-01', '2026-08-31'),
          currency: 'EUR',
          before: total(9),
          after: total(4),
        },
      ],
    },
    {
      budget_id: leisureBudget,
      periods: [
        {
          period: month('2026-10-01', '2026-10-31'),
          currency: 'EUR',
          before: total(0),
          after: total(5),
        },
      ],
    },
  ]

  const rows = () =>
    [...document.querySelectorAll('[data-budget]')].map((li) =>
      (li.textContent ?? '').replace(/\s+/g, ' ').trim(),
    )

  it("lists each budget's newest changed period with before → after and the earlier ones", async () => {
    await open(impacts())
    // As the budget pages name a period: no year within today's.
    const october = periodLabel(month('2026-10-01', '2026-10-31'), '2026-11-14')
    expect(october).not.toContain('2026')
    expect(rows()).toEqual([
      `Food: ${october}: ${formatMoney(EUR(55))} → ${formatMoney(EUR(50))}, and 2 earlier periods`,
      `Leisure: ${october}: ${formatMoney(EUR(0))} → ${formatMoney(EUR(5))}`,
    ])
    expect(pageText()).toContain('Moving “Coffee” under “Leisure”')
  })

  it('says one earlier period, and shows a converted total as such', async () => {
    const [food] = impacts()
    const converted: Total = {
      value: 31.5,
      exact: null,
      relation: '≥',
      missing_rates: ['KZT'],
    }
    await open([
      { ...food!, periods: [{ ...food!.periods[0]!, after: converted }, food!.periods[1]!] },
    ])
    const row = rows()[0]!
    expect(row).toContain('and 1 earlier period')
    expect(row).not.toContain('periods')
    expect(row).toContain(formatApprox({ value: 31.5, currency: 'EUR' }))
    expect(row).toContain('≥')
    // The app's note for a missing rate names both currencies, as on the Accounts page.
    expect(row).toContain('no KZT → EUR rate')
  })

  it('"Rewrite history" stays disabled until the field holds exactly rewrite history', async () => {
    const w = await open(impacts())
    const rewrite = () => button('Rewrite history')
    expect(rewrite().disabled).toBe(true)
    for (const almost of ['Rewrite history', 'rewrite history ', 'rewrite']) {
      await type('tag-history-confirm', almost)
      expect(rewrite().disabled).toBe(true)
    }
    await type('tag-history-confirm', 'rewrite history')
    expect(rewrite().disabled).toBe(false)
    rewrite().click()
    await settle()
    expect(w.emitted('rewrite')).toEqual([[]])
    expect(w.emitted('keep')).toBeUndefined()
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('"Keep history" emits keep', async () => {
    const w = await open(impacts())
    button('Keep history').click()
    await settle()
    expect(w.emitted('keep')).toEqual([[]])
    expect(w.emitted('rewrite')).toBeUndefined()
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('Cancel emits neither', async () => {
    const w = await open(impacts())
    button('Cancel').click()
    await settle()
    expect(w.emitted('keep')).toBeUndefined()
    expect(w.emitted('rewrite')).toBeUndefined()
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('starts with an empty field each time it opens', async () => {
    const w = await open(impacts())
    await type('tag-history-confirm', 'rewrite history')
    await w.setProps({ visible: false })
    await settle()
    await w.setProps({ visible: true })
    await settle()
    expect(input('tag-history-confirm').value).toBe('')
    expect(button('Rewrite history').disabled).toBe(true)
  })

  it('says what keeping history does for a merge and for a delete', async () => {
    const groceries = (await tagsRepo.create({ kind: 'category', name: 'Groceries' })).id
    await useTagsStore().load()
    await open(impacts(), { kind: 'merge', source_id: coffee, target_id: groceries })
    expect(pageText()).toContain('Merging “Coffee” into “Groceries”')
    expect(pageText()).toContain('“Coffee” is archived instead of merged')
    wrapper!.unmount()
    document.body.innerHTML = ''
    await open(impacts(), { kind: 'delete', id: coffee })
    expect(pageText()).toContain('Deleting “Coffee”')
    expect(pageText()).toContain('“Coffee” is archived instead of deleted')
  })

  it('names a total with no number', async () => {
    const [food] = impacts()
    const unknown: Total = {
      value: null,
      exact: null,
      relation: '≈',
      missing_rates: ['KZT', 'USD'],
    }
    await open([{ ...food!, periods: [{ ...food!.periods[0]!, before: unknown }] }])
    expect(rows()[0]).toContain(`no number no KZT, USD → EUR rate → ${formatMoney(EUR(50))}`)
  })
})
