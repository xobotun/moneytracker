import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { button, choose, pageText, settle } from '@/components/tags/__tests__/dom'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { ShortId } from '@/db/shortId'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import type { MoneyLoverMode } from '@/import/types'
import MoneyLoverAccounts from '../MoneyLoverAccounts.vue'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The MoneyLover account question (moneylover plan, Task 22; MLOVER-02). Every export, row and
// amount is made up.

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
const partOf = (account: string) => `moneylover-csv|${account}|EUR|`
const accountRule = (account: string, id: ShortId, mode: MoneyLoverMode): ImportRuleInput =>
  moneyLoverPartRule(partOf(account), { account_id: id, mode }, [])

const categoryRule = (name: string, id: ShortId): ImportRuleInput => ({
  source: 'moneylover-csv',
  account_id: null,
  pattern: { type: 'ml_category', name },
  outcome: { category_id: id },
})

async function rules(...list: ImportRuleInput[]) {
  h.tick()
  const stamp = new Date().toISOString()
  await held.db!.transaction((tx) => held.importRules!.saveIn(tx, list, stamp))
}
const drop = (text: string, name = 'moneylover.csv') => h.drop(text, name)
const text = () => pageText()
const part = (account: string) => h.store.moneyloverParts.find((p) => p.key === partOf(account))!
const wallet = mlCsv(
  mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
  mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
)

describe('MoneyLoverAccounts', () => {
  it('renders nothing with no MoneyLover export in review', async () => {
    const w = await h.mount(MoneyLoverAccounts)
    expect(w.find('[data-ml-accounts]').exists()).toBe(false)
  })

  it('MLOVER-02.2 the pre-picks are drawn derived, with their source on hover', async () => {
    // An account named like an app account is suggested: a cash account, with Add.
    await drop(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Cash EUR', '04/11/2026')))
    expect(part('Cash EUR')).toMatchObject({
      answer: { account_id: h.ids.cash, mode: 'add' },
      answer_source: 'suggested',
    })
    expect(h.store.phase).toBe('accounts')
    const w = await h.mount(MoneyLoverAccounts)
    const mode = w.find('[data-ml-account] span[title]')
    expect(mode.classes()).toContain('opacity-80')
    expect(mode.attributes('title')).toMatch(/^Suggested because/)
    expect(w.find('[data-add-count]').classes()).toContain('opacity-80')
    expect(w.text()).toContain('Cash EUR')
    // An answer of Pavel's is not drawn derived.
    await h.store.answerMoneyLoverPart(h.store.files[0]!.id, partOf('Cash EUR'), {
      account_id: h.ids.cash,
      mode: 'add',
    })
    await settle()
    expect(w.find('[data-ml-account] span[title]').exists()).toBe(false)
    expect(w.find('[data-add-count]').classes()).not.toContain('opacity-80')
  })

  it('MLOVER-02.1 picking an account and a mode answers the account', async () => {
    await drop(wallet)
    const w = await h.mount(MoneyLoverAccounts)
    await choose('ml-account-0', 'Cash EUR')
    expect(part('Wallet').answer).toEqual({ account_id: h.ids.cash, mode: 'augment' })
    expect(part('Wallet').answer_source).toBe('asked')
    expect(h.store.phase).toBe('review')
    const add = w.findAll('[role=radio], .p-togglebutton').find((b) => b.text() === 'Add')!
    await add.trigger('click')
    await settle()
    expect(part('Wallet').answer).toEqual({ account_id: h.ids.cash, mode: 'add' })
    const staged = (await held.staging!.value<ImportRuleInput[]>('rules')) ?? []
    expect(staged).toEqual([accountRule('Wallet', h.ids.cash, 'add')])
    await w.get('button[aria-label="Ignore the MoneyLover account Wallet"]').trigger('click')
    await settle()
    expect(part('Wallet').answer).toEqual({ ignore: true })
    expect(text()).toContain('Ignored')
  })

  it('MLOVER-02.6 an Add answer shows the rows it creates', async () => {
    await rules(
      accountRule('Wallet', h.ids.cash, 'add'),
      categoryRule('Household', h.ids.household),
    )
    await drop(wallet)
    await h.mount(MoneyLoverAccounts)
    expect(text()).toContain('2 new rows on Cash EUR')
    await h.store.answerMoneyLoverPart(h.store.files[0]!.id, partOf('Wallet'), {
      account_id: h.ids.cash,
      mode: 'augment',
    })
    await settle()
    expect(text()).not.toContain('new rows on')
  })

  it('MLOVER-02.4 an answer refused for recorded lines shows why and keeps the old answer', async () => {
    await rules(
      accountRule('Wallet', h.ids.cash, 'add'),
      categoryRule('Household', h.ids.household),
    )
    await drop(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')), 'a.csv')
    await h.store.importAllAsIs()
    h.store.dismissResult()
    await drop(wallet, 'b.csv')
    await h.mount(MoneyLoverAccounts)
    const before = part('Wallet').answer
    await choose('ml-account-0', 'Joint EUR')
    expect(text()).toContain('Joint EUR')
    expect(document.querySelector('[data-refusal]')!.textContent).toMatch(/Joint EUR/)
    expect(part('Wallet').answer).toEqual(before)
    expect(part('Wallet').answer).toMatchObject({ account_id: h.ids.cash })
  })

  it('MLOVER-02.7 two devices answers are named, none picked', async () => {
    await rules(accountRule('Wallet', h.ids.cash, 'add'))
    await rules(accountRule('Wallet', h.ids.joint, 'augment'))
    await drop(wallet)
    expect(part('Wallet').answer).toBeNull()
    const w = await h.mount(MoneyLoverAccounts)
    const conflict = w.get('[data-conflict]').text()
    expect(conflict).toContain('Cash EUR')
    expect(conflict).toContain('Joint EUR')
    expect(w.find('[data-ml-account] .p-select-label').text()).not.toMatch(/Cash EUR|Joint EUR/)
    // No answer yet: the button refuses to go on.
    button('Continue to the review').click()
    await settle()
    expect(document.querySelector('[data-refusal]')!.textContent).toContain('Wallet still needs')
  })

  it('MLOVER-02.2 a pre-picked Add keeps the page on the question until it is taken, and the question stays reachable in the review', async () => {
    await drop(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Cash EUR', '04/11/2026')))
    expect(h.store.phase).toBe('accounts')
    const w = await h.mount(MoneyLoverAccounts, { props: { collapsible: true } })
    expect(w.find('[data-ml-toggle]').exists()).toBe(false)
    button('Continue to the review').click()
    await settle()
    expect(h.store.phase).toBe('review')
    expect(part('Cash EUR').answer_source).toBe('asked')
    // In the review the answers are one button away.
    expect(w.find('[data-ml-account]').exists()).toBe(false)
    await w.get('[data-ml-toggle]').trigger('click')
    expect(w.find('[data-ml-account]').exists()).toBe(true)
    expect(text()).toContain('new row')
  })

  it('MLOVER-02.6 an Add whose categories are not mapped yet still shows the rows it will create, and how many need a category', async () => {
    await rules(accountRule('Wallet', h.ids.cash, 'add'))
    await drop(wallet)
    await h.mount(MoneyLoverAccounts)
    expect(text()).toContain('2 new rows on Cash EUR (2 need a category)')
    await h.store.answerMoneyLoverCategory('Household', h.ids.household)
    await settle()
    expect(text()).toContain('2 new rows on Cash EUR')
    expect(text()).not.toContain('need a category')
  })

  it('MLOVER-02.2 a pre-picked Ignore reads as a suggestion, never as an account answered; answered, it says the account is ignored', async () => {
    await drop(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Nowhere', '04/11/2026')))
    const w = await h.mount(MoneyLoverAccounts)
    const said = () => w.get('[data-ignored]').text()
    expect(said()).toBe('Ignore is suggested: its rows would record nothing.')
    expect(text()).not.toContain('Ignored: its rows record nothing.')
    await w.get('button[aria-label="Ignore the MoneyLover account Nowhere"]').trigger('click')
    await settle()
    expect(said()).toBe('Ignored: its rows record nothing.')
  })

  it('MLOVER-02.2 a pre-picked Ignore can be confirmed with its button', async () => {
    await drop(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Nowhere', '04/11/2026')))
    expect(part('Nowhere')).toMatchObject({ answer: { ignore: true }, answer_source: 'suggested' })
    const w = await h.mount(MoneyLoverAccounts)
    await w.get('button[aria-label="Ignore the MoneyLover account Nowhere"]').trigger('click')
    await settle()
    expect(part('Nowhere')).toMatchObject({ answer: { ignore: true }, answer_source: 'asked' })
  })
})
