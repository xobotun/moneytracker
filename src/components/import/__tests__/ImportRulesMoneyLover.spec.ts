import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { settle } from '@/components/tags/__tests__/dom'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import ImportRulesList from '../ImportRulesList.vue'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The rules list over MoneyLover rules (moneylover plan, Task 25).

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const PART = 'moneylover-csv|Wallet|EUR|'

async function mountOpen(): Promise<VueWrapper> {
  const w = await h.mount(ImportRulesList)
  await w.find('[aria-controls=import-rules-body]').trigger('click')
  await settle()
  return w
}
// The harness keeps a few bank rules of its own: only the MoneyLover ones are looked at.
const words = (w: VueWrapper) =>
  w
    .findAll('[data-rule] > span:first-child')
    .map((s) => s.text())
    .filter((t) => t.startsWith('MoneyLover'))
const button = (w: VueWrapper, verb: string) =>
  w
    .findAll('[data-rule]')
    .find((r) => r.text().startsWith('MoneyLover'))!
    .find(`button[aria-label^=${verb}]`)
const dialogButton = (text: string) =>
  [...document.querySelectorAll('[role=dialog] button')].find(
    (b) => b.textContent?.trim() === text,
  ) as HTMLButtonElement
async function pick(labelId: string, name: string): Promise<void> {
  const select = document.querySelector(`[aria-labelledby=${labelId}]`)!.closest('.p-select')!
  select.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await settle()
  const option = [...document.querySelectorAll('[role=option]')].find(
    (o) => (o.querySelector('[data-option-name]') ?? o).textContent?.trim() === name,
  ) as HTMLElement
  option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  await settle()
}
const live = () =>
  h.store.rules.filter((r) => r.deleted_at_utc === null && r.source === 'moneylover-csv')

describe('ImportRulesList over MoneyLover rules', () => {
  it('MLOVER-02.7 a mode changed in the rules list updates the rule in place', async () => {
    h.tick()
    await h.store.saveRule(moneyLoverPartRule(PART, { account_id: h.ids.cash, mode: 'add' }, []))
    const before = live()[0]!
    const w = await mountOpen()
    expect(words(w)).toEqual(['MoneyLover · Wallet · EUR → Cash EUR (Add)'])
    await button(w, 'Edit').trigger('click')
    await settle()
    const augment = [
      ...document.querySelectorAll<HTMLElement>(
        '[role=dialog] [role=button], [role=dialog] .p-togglebutton',
      ),
    ].find((b) => b.textContent?.trim() === 'Augment')!
    augment.click()
    await settle()
    h.tick()
    dialogButton('Save').click()
    await settle()
    expect(live()).toHaveLength(1)
    expect(live()[0]!.id).toBe(before.id)
    expect(live()[0]!.outcome).toEqual({ account_id: h.ids.cash, mode: 'augment' })
    expect(words(w)).toEqual(['MoneyLover · Wallet · EUR → Cash EUR (Augment)'])
  })

  it('MLOVER-02.7 Ignore changed to an account replaces the rule', async () => {
    h.tick()
    await h.store.saveRule(moneyLoverPartRule(PART, { ignore: true }, []))
    const old = live()[0]!
    const w = await mountOpen()
    expect(words(w)).toEqual(['MoneyLover · Wallet · EUR → ignored'])
    await button(w, 'Edit').trigger('click')
    await settle()
    const box = document.querySelector<HTMLInputElement>('#rule-ignore')!
    box.click()
    await settle()
    await pick('rule-account-label', 'Cash EUR')
    h.tick()
    dialogButton('Save').click()
    await settle()
    expect(live()).toHaveLength(1)
    expect(live()[0]!.id).not.toBe(old.id)
    expect(live()[0]!.outcome).toEqual({ account_id: h.ids.cash, mode: 'augment' })
    expect(words(w)).toEqual(['MoneyLover · Wallet · EUR → Cash EUR (Augment)'])
  })

  it('MLOVER-02.7 an account changed to another account replaces the rule', async () => {
    h.tick()
    await h.store.saveRule(moneyLoverPartRule(PART, { account_id: h.ids.cash, mode: 'add' }, []))
    const old = live()[0]!
    const w = await mountOpen()
    await button(w, 'Edit').trigger('click')
    await settle()
    await pick('rule-account-label', 'Revolut EUR')
    h.tick()
    dialogButton('Save').click()
    await settle()
    expect(live()).toHaveLength(1)
    expect(live()[0]!.id).not.toBe(old.id)
    expect(live()[0]!.outcome).toEqual({ account_id: h.ids.revolut, mode: 'add' })
    expect(words(w)).toEqual(['MoneyLover · Wallet · EUR → Revolut EUR (Add)'])
  })

  it('MLOVER-02.7 an account changed to Ignore replaces the rule', async () => {
    h.tick()
    await h.store.saveRule(moneyLoverPartRule(PART, { account_id: h.ids.cash, mode: 'add' }, []))
    const old = live()[0]!
    const w = await mountOpen()
    await button(w, 'Edit').trigger('click')
    await settle()
    document.querySelector<HTMLInputElement>('#rule-ignore')!.click()
    await settle()
    h.tick()
    dialogButton('Save').click()
    await settle()
    expect(live()).toHaveLength(1)
    expect(live()[0]!.id).not.toBe(old.id)
    expect(live()[0]!.outcome).toEqual({ ignore: true })
    expect(words(w)).toEqual(['MoneyLover · Wallet · EUR → ignored'])
  })

  it('MLOVER-09.1 a category rule reads and edits', async () => {
    h.tick()
    const rule: ImportRuleInput = {
      source: 'moneylover-csv',
      account_id: null,
      pattern: { type: 'ml_category', name: 'Groceries' },
      outcome: { category_id: h.ids.groceries },
    }
    await h.store.saveRule(rule)
    const w = await mountOpen()
    expect(words(w)).toHaveLength(1)
    expect(words(w)[0]).toContain('MoneyLover category "Groceries" → ')
    await button(w, 'Edit').trigger('click')
    await settle()
    expect(document.querySelector('#rule-category')).not.toBeNull()
    expect(document.querySelector('#rule-account-label')).toBeNull()
    expect(document.querySelector<HTMLInputElement>('#rule-category')!.value).toContain('Groceries')
    h.tick()
    dialogButton('Save').click()
    await settle()
    // Saved from its category field: no "Pick an account" refusal, the same rule.
    expect(document.querySelector('[role=dialog]')).toBeNull()
    expect(live()).toHaveLength(1)
    expect(live()[0]!.outcome).toEqual({ category_id: h.ids.groceries })
    // Deleting it is as for any rule.
    await button(w, 'Delete').trigger('click')
    await settle()
    expect(live()).toHaveLength(0)
  })
})
