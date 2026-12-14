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
import type { BudgetImpact, IncomeEdit, TagEdit } from '@/budgets/tagHistory'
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

  async function open(
    impacts: BudgetImpact[],
    edit?: TagEdit,
    more: { income?: IncomeEdit; canKeep?: boolean; twoSaves?: boolean } = {},
  ) {
    wrapper = mount(TagHistoryDialog, {
      attachTo: document.body,
      props: {
        edit: edit ?? { kind: 'move', id: coffee, parent_id: leisure },
        impacts,
        visible: true,
        ...more,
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

  // Row 18 of A1's table (BUDGET-05.9): Keep widens rules from the current period on, which can
  // change a closed period below a group that keeps money out.
  it('BUDGET-05.9 GAUGE-02.7 a Keep that changes closed periods lists them and needs rewrite history typed', async () => {
    const keepChanges: BudgetImpact[] = [
      {
        budget_id: leisureBudget,
        periods: [
          {
            period: month('2026-11-02', '2026-11-08'),
            currency: 'EUR',
            before: total(10),
            after: total(0),
          },
        ],
      },
    ]
    const spy = vi.spyOn(useBudgetsStore(), 'keepHistoryImpact').mockReturnValue(keepChanges)
    const w = await open(impacts(), { kind: 'merge', source_id: coffee, target_id: leisure })
    expect(spy).toHaveBeenCalledWith({ kind: 'merge', source_id: coffee, target_id: leisure }, null)
    const keepList = document.querySelector('[data-keep-changes]')
    expect(keepList?.textContent).toContain('Leisure')
    expect(keepList?.textContent).toContain(formatMoney(EUR(10)))
    expect(button('Keep history').disabled).toBe(true)
    button('Keep history').click()
    await settle()
    expect(w.emitted('keep')).toBeUndefined()
    await type('tag-history-confirm', 'rewrite history')
    button('Keep history').click()
    await settle()
    expect(w.emitted('keep')).toEqual([[]])
  })

  it('BUDGET-05.10 a Keep that changes closed periods says why rewrite history is needed', async () => {
    const keepChanges: BudgetImpact[] = [
      {
        budget_id: leisureBudget,
        periods: [
          { period: month('2026-11-02', '2026-11-08'), currency: 'EUR', before: total(10), after: total(0) },
        ],
      },
    ]
    vi.spyOn(useBudgetsStore(), 'keepHistoryImpact').mockReturnValue(keepChanges)
    await open(impacts(), { kind: 'merge', source_id: coffee, target_id: leisure })
    const why = document.querySelector('[data-rewrite-why]')
    expect(why?.textContent).toContain('Why you type it')
    expect(why?.textContent).toContain('which tags the budgets')
    expect(why?.id).toBe('tag-history-confirm-why')
    expect(document.getElementById('tag-history-confirm')?.getAttribute('aria-describedby')).toBe(
      'tag-history-confirm-why',
    )
  })

  it.each(['Rewrite history', 'rewrite history ', 'rewrite  history', 'rewrite'])(
    'BUDGET-05.9 Keep with changes accepts only "rewrite history" exactly, not %j; Cancel emits neither (row 18)',
    async (near) => {
      const keepChanges: BudgetImpact[] = [
        {
          budget_id: leisureBudget,
          periods: [
            {
              period: month('2026-11-02', '2026-11-08'),
              currency: 'EUR',
              before: total(10),
              after: total(0),
            },
          ],
        },
      ]
      vi.spyOn(useBudgetsStore(), 'keepHistoryImpact').mockReturnValue(keepChanges)
      const w = await open(impacts(), { kind: 'merge', source_id: coffee, target_id: leisure })
      await type('tag-history-confirm', near)
      expect(button('Keep history').disabled).toBe(true)
      button('Keep history').click()
      await settle()
      expect(w.emitted('keep')).toBeUndefined()
      button('Cancel').click()
      await settle()
      expect(w.emitted('keep')).toBeUndefined()
      expect(w.emitted('rewrite')).toBeUndefined()
    },
  )

  // Review D2: the one typed field serves Keep too, so Enter in it must not mean Rewrite.
  it('BUDGET-05.9 TAGS-14.2 Enter in the field rewrites nothing while Keep history is offered', async () => {
    vi.spyOn(useBudgetsStore(), 'keepHistoryImpact').mockReturnValue([])
    const w = await open(impacts(), { kind: 'merge', source_id: coffee, target_id: leisure })
    await type('tag-history-confirm', 'rewrite history')
    document.querySelector('[role=dialog] form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    expect(w.emitted('rewrite')).toBeUndefined()
    expect(w.emitted('keep')).toBeUndefined()
    // The buttons still do what they say.
    button('Rewrite history').click()
    await settle()
    expect(w.emitted('rewrite')).toEqual([[]])
  })

  it('BUDGET-05.9 GAUGE-02.7 Enter rewrites when Rewrite history is the only choice', async () => {
    const w = await open(impacts(), { kind: 'income', id: coffee, is_income: true })
    await type('tag-history-confirm', 'rewrite history')
    document.querySelector('[role=dialog] form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    expect(w.emitted('rewrite')).toEqual([[]])
  })

  // Review N2: beside a filled "Keep history", the destructive choice stays outlined.
  it('BUDGET-05.9 "Rewrite history" is outlined danger and "Keep history" filled', async () => {
    await open(impacts())
    const rewrite = button('Rewrite history')
    expect(rewrite.classList).toContain('p-button-danger')
    expect(rewrite.classList).toContain('p-button-outlined')
    expect(button('Keep history').classList).not.toContain('p-button-outlined')
  })

  it('BUDGET-05.9 a Keep that changes no closed period needs nothing typed', async () => {
    vi.spyOn(useBudgetsStore(), 'keepHistoryImpact').mockReturnValue([])
    await open(impacts(), { kind: 'merge', source_id: coffee, target_id: leisure })
    expect(document.querySelector('[data-keep-changes]')).toBeNull()
    expect(button('Keep history').disabled).toBe(false)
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

  describe('GAUGE-02.7 an income-flag change', () => {
    const buttons = () =>
      [...document.querySelectorAll('[role=dialog] button')]
        .map((b) => (b.textContent ?? '').trim())
        .filter((t) => t !== '')

    it('GAUGE-02.7 the question names the income change and the affected budgets, with confirm and cancel only', async () => {
      const w = await open(impacts(), { kind: 'income', id: coffee, is_income: true })
      expect(pageText()).toContain(
        'Marking “Coffee” as an income category changes what these budgets counted in periods that have ended',
      )
      expect(rows().map((r) => r.split(':')[0])).toEqual(['Food', 'Leisure'])
      // No Keep history: Rewrite history, once typed (as for a move), or Cancel.
      expect(pageText()).not.toContain('Keep history')
      expect(pageText()).toContain('The old counts are not kept')
      expect(buttons()).toEqual(['Cancel', 'Rewrite history'])
      button('Cancel').click()
      await settle()
      expect(w.emitted('rewrite')).toBeUndefined()
      expect(w.emitted('keep')).toBeUndefined()
      expect(w.emitted('update:visible')).toEqual([[false]])
      await w.setProps({ visible: false })
      await settle()
      await w.setProps({ visible: true })
      await settle()
      const rewrite = () => button('Rewrite history')
      expect(rewrite().disabled).toBe(true)
      for (const almost of ['Rewrite history', 'rewrite']) {
        await type('tag-history-confirm', almost)
        expect(rewrite().disabled).toBe(true)
      }
      await type('tag-history-confirm', 'rewrite history')
      expect(rewrite().disabled).toBe(false)
      rewrite().click()
      await settle()
      expect(w.emitted('rewrite')).toEqual([[]])
      expect(w.emitted('keep')).toBeUndefined()
    })

    it('GAUGE-02.7 names a flag turned off, or inherited, by what it does', async () => {
      const earnings = (
        await tagsRepo.create({ kind: 'category', name: 'Earnings', is_income: true })
      ).id
      const salary = (
        await tagsRepo.create({
          kind: 'category',
          name: 'Salary',
          parent_id: earnings,
          is_income: false,
        })
      ).id
      await useTagsStore().load()
      await open(impacts(), { kind: 'income', id: salary, is_income: null })
      expect(pageText()).toContain(
        'Letting “Salary” inherit its income flag from “Earnings” changes',
      )
      wrapper!.unmount()
      document.body.innerHTML = ''
      await open(impacts(), { kind: 'income', id: coffee, is_income: false })
      expect(pageText()).toContain('Marking “Coffee” as not an income category changes')
      wrapper!.unmount()
      document.body.innerHTML = ''
      await open(impacts(), { kind: 'income', id: coffee, is_income: null })
      expect(pageText()).toContain(
        'Letting “Coffee” inherit its income flag (not an income category) changes',
      )
    })

    it('GAUGE-02.7 a move saved with a flag change names both, and keeping history says the flag goes along', async () => {
      await open(
        impacts(),
        { kind: 'move', id: coffee, parent_id: leisure },
        {
          income: { kind: 'income', id: coffee, is_income: true },
        },
      )
      expect(pageText()).toContain(
        'Moving “Coffee” under “Leisure” and marking it as an income category changes',
      )
      // Keep history is offered only when the flag where the tag is changes no closed period.
      expect(pageText()).toContain(
        'The archived “Coffee” takes the new income flag too, which changes no period that has ended.',
      )
      expect(pageText()).not.toContain('as listed above')
      expect(pageText()).not.toContain('in two saves')
      expect(buttons()).toEqual(['Cancel', 'Rewrite history', 'Keep history'])
    })

    it('GAUGE-02.7 a move saved with a flag change, the move changing no past, is a warning only', async () => {
      await open(
        impacts(),
        { kind: 'move', id: coffee, parent_id: leisure },
        {
          income: { kind: 'income', id: coffee, is_income: true },
          canKeep: false,
        },
      )
      expect(pageText()).toContain(
        'Moving “Coffee” under “Leisure” and marking it as an income category changes',
      )
      expect(pageText()).not.toContain('Keep history')
      expect(pageText()).not.toContain('in two saves') // the move has no history to keep
      expect(buttons()).toEqual(['Cancel', 'Rewrite history'])
      expect(button('Rewrite history').disabled).toBe(true)
    })

    it('GAUGE-02.7 a move saved with a flag that changes the past where the tag is: Rewrite or Cancel, and two saves suggested', async () => {
      await open(
        impacts(),
        { kind: 'move', id: coffee, parent_id: leisure },
        {
          income: { kind: 'income', id: coffee, is_income: true },
          canKeep: false,
          twoSaves: true,
        },
      )
      expect(pageText()).toContain(
        'Moving “Coffee” under “Leisure” and marking it as an income category changes',
      )
      expect(pageText()).toContain(
        'To keep the history of the move, change the parent and the income flag in two saves.',
      )
      expect(pageText()).not.toContain('Keep history:')
      expect(buttons()).toEqual(['Cancel', 'Rewrite history'])
      expect(button('Rewrite history').disabled).toBe(true)
    })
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
