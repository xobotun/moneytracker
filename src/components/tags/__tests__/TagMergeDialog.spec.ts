import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from 'vitest'
import { primeIcon } from '@/icons/sets'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { Database } from '@/db/Database'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { getBudgetRepositories, setBudgetRepositories } from '@/budgets/init'
import type { BudgetRepositories } from '@/budgets/repository'
import { createSqliteBudgetRepositories } from '@/db/repositories/budgets'
import { CALENDAR_MONTH, EUR, settings, tagRule } from '@/budgets/__tests__/fixtures'
import { useAccountsStore } from '@/stores/accounts'
import { useBudgetsStore } from '@/stores/budgets'
import { useTransactionsStore } from '@/stores/transactions'
import type { Tag } from '@/db/types'
import { useTagsStore } from '@/stores/tags'
import TagMergeDialog from '../TagMergeDialog.vue'
import { button, choose, input, optionsOf, pageText, settle, stubBrowser, type } from './dom'
import { addAccount, spend } from './records'

// Real store and repositories over an in-memory database; only the
// module-level repository registry is replaced.
let tagsRepo: TagsRepository
let detailsRepo: TagDetailsRepository
// What the budgets store reads, for the merges that may change budgets' past.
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

describe('TagMergeDialog', () => {
  let db: Database
  let pinia: Pinia
  let wrapper: VueWrapper | null = null

  beforeAll(stubBrowser)

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    tagsRepo = new TagsRepository(db)
    detailsRepo = new TagDetailsRepository(db)
    accountsRepo = new AccountsRepository(db)
    groupingsRepo = new AccountGroupingsRepository(db)
    transactionsRepo = new TransactionsRepository(db)
    appliedRepo = new AppliedRatesRepository(db)
    // A merge asks the budgets first, whether there are any.
    setBudgetRepositories(createSqliteBudgetRepositories(db, () => new Date()))
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    setBudgetRepositories(null)
    await db.close()
  })

  async function open(source: Tag) {
    await useTagsStore().load()
    wrapper = mount(TagMergeDialog, {
      attachTo: document.body,
      props: { source, visible: true },
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    await settle()
    return wrapper
  }

  async function pick(field: string, choice: 'source' | 'target' | 'other') {
    input(`merge-${field}-${choice}`).click()
    await settle()
  }

  async function twoLocations() {
    const a = await tagsRepo.create({ kind: 'location', name: 'REWE Mitte' })
    const b = await tagsRepo.create({ kind: 'location', name: 'REWE Markt' })
    const at = (address: string, latitude: number) => ({
      address,
      latitude,
      longitude: 13.4,
      merchant_id: null,
    })
    await detailsRepo.setLocation(a.id, at('Weg 1', 52.5))
    await detailsRepo.setLocation(b.id, at('Weg 2', 52.6))
    return { a, b }
  }

  it("lists targets of the same kind without the source's subtree", async () => {
    const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
    await tagsRepo.create({ kind: 'category', name: 'Groceries', parent_id: food.id })
    const fun = await tagsRepo.create({ kind: 'category', name: 'Fun' })
    await tagsRepo.create({ kind: 'category', name: 'Games', parent_id: fun.id })
    await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
    await open(food)
    expect((await optionsOf('merge-target')).map((o) => o.textContent?.trim())).toEqual([
      'Fun',
      'Fun › Games',
    ])
  })

  /** The texts of the elements matching `selector` in the merge warning, whitespace collapsed. */
  const inWarning = (selector: string) =>
    [...document.querySelectorAll(`[role=status] ${selector}`)].map((el) =>
      el.textContent?.replace(/\s+/g, ' ').trim(),
    )

  /** The sentences of the merge warning, one per line (the names' pills are not one). */
  const warning = () => inWarning('p')

  /** The names the warning shows as moving, one per pill. */
  const movingNames = () => inWarning('ul[aria-label="Names that move"] > li')

  it('warns with the use count before merging', async () => {
    const mia = await tagsRepo.create({ kind: 'tag', name: 'mia' })
    await tagsRepo.create({ kind: 'tag', name: 'family' })
    const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
    await spend(db, await addAccount(db, [mia.id]), food.id, [mia.id])
    await open(mia)
    await choose('merge-target', 'family')
    expect(warning()).toEqual([
      'mia will be deleted.',
      'Its 2 uses move to family.',
      'These names become other names of family:',
      'family keeps its colour, icon and description.',
    ])
    expect(movingNames()).toEqual(['mia'])
    expect(pageText()).toContain("A merge can't be undone: mia can't be restored afterwards.")
    expect(await tagsRepo.findById(mia.id)).not.toBeNull()
  })

  it('names the source by its name and the target by its path, as chips in their looks', async () => {
    const lunch = await tagsRepo.create({
      kind: 'category',
      name: 'Lunch',
      colour: '#aa0000',
      icon: primeIcon('car'),
    })
    await tagsRepo.create({ kind: 'category', name: 'Sandwich', parent_id: lunch.id })
    const fun = await tagsRepo.create({
      kind: 'category',
      name: 'Fun',
      colour: '#0000aa',
      icon: primeIcon('shop'),
    })
    await tagsRepo.create({ kind: 'category', name: 'Games', parent_id: fun.id })
    await open(lunch)
    await choose('merge-target', 'Fun › Games')

    expect(inWarning('[data-tag=source]')).toEqual(['Lunch'])
    // The target inherits its look from Fun.
    const targets = inWarning('[data-tag=target]')
    expect(targets.length).toBeGreaterThan(1)
    expect(new Set(targets)).toEqual(new Set(['Fun › Games']))
    const icon = (chip: string) =>
      document.querySelector<HTMLElement>(`[role=status] [data-tag=${chip}] [aria-hidden=true]`)!
    expect(icon('source').className).toContain('pi-car')
    expect(icon('source').style.color).toBe('rgb(170, 0, 0)')
    expect(icon('target').className).toContain('pi-shop')
    expect(icon('target').style.color).toBe('rgb(0, 0, 170)')
    expect(warning()).toContain('Its sub-categories move under Fun › Games.')
  })

  /** A category called `name` with `synonyms`, under Meals: siblings cannot share names. */
  async function meal(name: string, synonyms: string[] = []) {
    const meals = await tagsRepo.create({ kind: 'category', name: 'Meals' })
    return tagsRepo.create({ kind: 'category', name, synonyms, parent_id: meals.id })
  }

  it('lists as pills only the names the target does not have yet', async () => {
    const lunch = await meal('Lunch', ['Midday'])
    await tagsRepo.create({ kind: 'category', name: 'Food', synonyms: ['lunch'] })
    await spend(db, await addAccount(db), lunch.id)
    await open(lunch)
    await choose('merge-target', 'Food')
    expect(movingNames()).toEqual(['Midday'])
    expect(warning()).toEqual([
      'Lunch will be deleted.',
      'Its 1 use moves to Food (parts of one transaction in both are added together).',
      'These names become other names of Food:',
      'Food keeps its colour, icon and description.',
    ])
  })

  it('lists the names of tags merged into the source earlier too', async () => {
    const work = await tagsRepo.create({ kind: 'tag', name: 'work' })
    await tagsRepo.create({ kind: 'tag', name: 'career' })
    // Merged on another device: sync copies no names along a merge chain, so
    // work has no synonym "job" and only the chain finds it.
    const at = '2026-10-01T00:00:00.000Z'
    await db.run(
      `INSERT INTO tags (id, kind, name, merged_into_id, moved_at_utc, created_at_utc,
         updated_at_utc, deleted_at_utc)
       VALUES ('job000000001', 'tag', 'job', ?, ?, ?, ?, ?)`,
      [work.id, at, at, at, at],
    )
    await open(work)
    await choose('merge-target', 'career')
    expect(movingNames()).toEqual(['work', 'job'])
  })

  it('says so when the target has every name already', async () => {
    const lunch = await meal('Lunch')
    await tagsRepo.create({ kind: 'category', name: 'Food', synonyms: ['LUNCH'] })
    await open(lunch)
    await choose('merge-target', 'Food')
    expect(warning()).toContain('Its names are already other names of Food.')
    expect(warning().join(' ')).not.toContain('These names')
    expect(movingNames()).toEqual([])
  })

  it('merges and emits merged', async () => {
    const lunch = await tagsRepo.create({ kind: 'category', name: 'Lunch' })
    const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
    const w = await open(lunch)
    expect(button('Merge').disabled).toBe(true)
    await choose('merge-target', 'Food')
    button('Merge').click()
    await settle()
    expect(await tagsRepo.findById(lunch.id)).toBeNull()
    expect((await tagsRepo.findById(food.id))!.synonyms).toEqual(['Lunch'])
    expect(w.emitted('merged')).toHaveLength(1)
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('asks for each conflicting detail and passes the answers', async () => {
    const { a, b } = await twoLocations()
    await open(a)
    await choose('merge-target', 'REWE Markt')
    expect(pageText()).toContain('Address: the two differ')
    expect(pageText()).toContain('Position: the two differ')
    await pick('address', 'other')
    await type('merge-address-value', 'Weg 3')
    await pick('position', 'source')
    button('Merge').click()
    await settle()
    expect(await detailsRepo.getLocation(b.id)).toMatchObject({
      address: 'Weg 3',
      latitude: 52.5,
    })
  })

  it("asks which side's Online shop to keep", async () => {
    const a = await tagsRepo.create({ kind: 'merchant', name: 'Shop A' })
    const b = await tagsRepo.create({ kind: 'merchant', name: 'Shop B' })
    await detailsRepo.setMerchant(a.id, { default_category_id: null, is_online: true })
    await detailsRepo.setMerchant(b.id, { default_category_id: null, is_online: false })
    await open(a)
    await choose('merge-target', 'Shop B')
    expect(pageText()).toContain('Online shop: the two differ')
    expect(pageText()).toContain('on (Shop A)')
    expect(pageText()).toContain('off (Shop B)')
    await pick('is_online', 'source')
    button('Merge').click()
    await settle()
    expect((await detailsRepo.getMerchant(b.id))!.is_online).toBe(true)
  })

  it('asks about a differing journey currency, another one typed in a currency field', async () => {
    const tbilisi = await tagsRepo.create({ kind: 'journey', name: 'Tbilisi' })
    const georgia = await tagsRepo.create({ kind: 'journey', name: 'Georgia' })
    const dates = { start_date: null, end_date: null }
    await detailsRepo.setJourney(tbilisi.id, { ...dates, currency: 'GEL' })
    await detailsRepo.setJourney(georgia.id, { ...dates, currency: 'EUR' })
    await open(tbilisi)
    await choose('merge-target', 'Georgia')
    expect(pageText()).toContain('Currency: the two differ')
    expect(pageText()).toContain('GEL (Tbilisi)')
    expect(pageText()).toContain('EUR (Georgia)')
    await pick('currency', 'other')
    await type('merge-currency-value', 'U SD')
    expect(pageText()).toContain('A currency code has no spaces.')
    expect(button('Merge').disabled).toBe(true)
    await type('merge-currency-value', 'usd')
    button('Merge').click()
    await settle()
    expect((await detailsRepo.getJourney(georgia.id))!.currency).toBe('USD')
  })

  it('keeps Merge disabled until every conflict is answered', async () => {
    const { a } = await twoLocations()
    await open(a)
    await choose('merge-target', 'REWE Markt')
    expect(button('Merge').disabled).toBe(true)
    await pick('address', 'target')
    expect(button('Merge').disabled).toBe(true)
    await pick('position', 'target')
    expect(button('Merge').disabled).toBe(false)
  })

  describe("budgets' past (design §7.2)", () => {
    let repos: BudgetRepositories
    let month: ShortId
    let food: Tag
    let coffee: Tag
    let groceries: Tag
    let account: ShortId

    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(2026, 10, 14, 12, 0, 0)) // today: 14 Nov 2026
      repos = getBudgetRepositories()
      food = await tagsRepo.create({ kind: 'category', name: 'Food' })
      coffee = await tagsRepo.create({ kind: 'category', name: 'Coffee', parent_id: food.id })
      groceries = await tagsRepo.create({ kind: 'category', name: 'Groceries' })
      account = await addAccount(db)
      await spend(db, account, coffee.id) // 5 € on 1 Jul 2026
      month = (await repos.periods.create('Calendar month', '2020-01-01', CALENDAR_MONTH)).id
    })

    afterEach(async () => {
      const budgets = useBudgetsStore()
      for (const s of [budgets, useTransactionsStore(), useAccountsStore()]) s.$dispose()
      await new Promise((resolve) => setTimeout(resolve, 10))
      await budgets.whenCountsWritten()
      vi.useRealTimers()
    })

    async function budgetOn(tag: Tag): Promise<ShortId> {
      const budget = await repos.budgets.create(
        { name: tag.name, colour: null, icon: null },
        '2026-01-01',
        settings({ rule: tagRule(tag.id), period_id: month }),
      )
      return budget.id
    }

    const historyDialog = () =>
      [...document.querySelectorAll('[role=dialog]')].find((d) =>
        d.textContent?.includes("This changes budgets' past"),
      )

    async function mergeCoffeeIntoGroceries() {
      const w = await open(coffee)
      await choose('merge-target', 'Groceries')
      button('Merge').click()
      await settle()
      return w
    }

    it("a merge that changes a budget's past asks first; keeping history archives the source", async () => {
      await budgetOn(food)
      const w = await mergeCoffeeIntoGroceries()
      expect(historyDialog()).toBeDefined()
      expect((await tagsRepo.findById(coffee.id))!.merged_into_id).toBeNull()
      button('Keep history').click()
      await settle()
      const kept = await tagsRepo.findById(coffee.id)
      expect(kept).toMatchObject({
        merged_into_id: null,
        description: 'Replaced by Groceries on 14 Nov 2026',
      })
      expect(kept!.archived_at_utc).not.toBeNull()
      expect(w.emitted('merged')).toEqual([[]])
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('rewriting history merges, and the budgets count the rows it moved', async () => {
      const groceriesBudget = await budgetOn(groceries)
      // This month's coffee: the budgets store must read the rows the merge rewrote.
      const amount = moneyAmount(300, 2, 'EUR')
      await transactionsRepo.create({
        account_id__from: account,
        account_id__to: null,
        amount__from: amount,
        amount__to: amount,
        categories: [{ category_id: coffee.id, amount__from: amount, amount__to: amount }],
        location_id: null,
        location_lat: null,
        location_lon: null,
        tags: [],
        transaction_at: localMoment('2026-11-10T12:00:00.000+01:00', 'Europe/Berlin'),
        date_override: null,
      })
      const w = await mergeCoffeeIntoGroceries()
      expect(historyDialog()).toBeDefined()
      const budgets = useBudgetsStore()
      expect(budgets.view(groceriesBudget)?.shown?.spent.value).toBe(0)
      await type('tag-history-confirm', 'rewrite history')
      button('Rewrite history').click()
      await settle()
      expect(await tagsRepo.findById(coffee.id)).toBeNull()
      expect(w.emitted('merged')).toEqual([[]])
      expect(budgets.view(groceriesBudget)?.shown?.spent.value).toBe(3)
      expect(
        budgets.view(groceriesBudget)?.history.find((p) => p.period.start === '2026-07-01')?.by_end
          .value,
      ).toBe(5)
    })

    // The merge rewrites the budget rows that name the source (T6) behind the budgets store's
    // copy: the store reads them again, or a save from its copy would write the source back.
    it('after a merge the budgets hold the rules it rewrote, and a save keeps the target', async () => {
      const lunch = await tagsRepo.create({ kind: 'category', name: 'Lunch' })
      const lunchBudget = await budgetOn(lunch)
      const w = await open(lunch)
      await choose('merge-target', 'Groceries')
      button('Merge').click()
      await settle()
      expect(historyDialog()).toBeUndefined()
      expect(w.emitted('merged')).toEqual([[]])
      const budgets = useBudgetsStore()
      expect(budgets.versionsOf(lunchBudget).map((v) => v.settings?.rule)).toEqual([
        tagRule(groceries.id),
      ])

      const shown = budgets.view(lunchBudget)!.shown!.period
      await budgets.saveSettings(lunchBudget, { limit: EUR(900) }, 'from_this', shown)
      const stored = (await repos.budgets.listVersions()).filter((v) => v.budget_id === lunchBudget)
      expect(stored.map((v) => [v.from, v.settings?.rule])).toEqual([
        ['2026-01-01', tagRule(groceries.id)],
        ['2026-11-01', tagRule(groceries.id)],
      ])
    })

    // Final review I2, refined: a load in flight read the rules before the merge rewrote them;
    // the store must not settle on what that load read.
    it('a merge while the budgets are being read: the store ends with the merged rule', async () => {
      const lunch = await tagsRepo.create({ kind: 'category', name: 'Lunch' })
      const lunchBudget = await budgetOn(lunch)
      const budgets = useBudgetsStore()
      await budgets.load()
      // A page entered meanwhile: its load has read the rules and is still running.
      let release!: () => void
      const held = new Promise<void>((resolve) => (release = resolve))
      const versions = repos.budgets.listVersions.bind(repos.budgets)
      vi.spyOn(repos.budgets, 'listVersions').mockImplementationOnce(async () => {
        const rows = await versions()
        await held
        return rows
      })
      const page = budgets.load()
      await vi.waitFor(() => expect(repos.budgets.listVersions).toHaveBeenCalled())
      const w = await open(lunch)
      await choose('merge-target', 'Groceries')
      button('Merge').click()
      await settle()
      release()
      await page
      await vi.waitFor(() => expect(w.emitted('merged')).toEqual([[]]))
      expect(budgets.versionsOf(lunchBudget).map((v) => v.settings?.rule)).toEqual([
        tagRule(groceries.id),
      ])
    })

    it('a merge that changes nothing merges at once', async () => {
      await budgetOn(groceries)
      const lunch = await tagsRepo.create({ kind: 'category', name: 'Lunch' })
      const w = await open(lunch)
      await choose('merge-target', 'Groceries')
      button('Merge').click()
      await settle()
      expect(historyDialog()).toBeUndefined()
      expect(await tagsRepo.findById(lunch.id)).toBeNull()
      expect(w.emitted('merged')).toEqual([[]])
      expect(useBudgetsStore().loaded).toBe(true) // it looked
    })
  })
})
