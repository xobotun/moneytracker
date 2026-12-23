import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { settle } from '@/components/tags/__tests__/dom'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'
import ImportRulesList from '../ImportRulesList.vue'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const rule = (
  pattern: ImportRuleInput['pattern'],
  outcome: ImportRuleInput['outcome'],
  over = {},
) => ({ source: null, account_id: null, pattern, outcome, ...over }) as ImportRuleInput

async function mountOpen(): Promise<VueWrapper> {
  const w = await h.mount(ImportRulesList)
  await w.find('[aria-controls=import-rules-body]').trigger('click')
  await settle()
  return w
}

const words = (w: VueWrapper) => w.findAll('[data-rule] > span:first-child').map((s) => s.text())

/** Opens the Select with `id` (its label) in the dialog and picks the option `name`. */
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

const addButton = (w: VueWrapper) =>
  w.findAll('button').find((b) => b.text() === 'Add a card or IBAN')!

const dialogButton = (text: string) =>
  [...document.querySelectorAll('[role=dialog] button')].find(
    (b) => b.textContent?.trim() === text,
  ) as HTMLButtonElement

describe('ImportRulesList', () => {
  it('lists every rule in words', async () => {
    const { ids } = h
    h.tick()
    await h.store.saveRule(
      rule({ type: 'part', part: 'revolut-csv|Current|EUR|' }, { account_id: ids.revolut }),
    )
    await h.store.saveRule(
      rule({ type: 'part', part: 'revolut-csv|Savings|EUR|Test' }, { ignore: true }),
    )
    await h.store.saveRule(
      rule(
        { type: 'text', text: 'REWE.de', prefix: false, kind: null, sign: null },
        { merchant_id: ids.rewe, category_id: ids.groceries },
        { account_id: ids.revolut },
      ),
    )
    await h.store.saveRule(
      rule({ type: 'identifier', identifier: '****5678' }, { account_id: ids.idbank }),
    )
    await h.store.saveRule(rule({ type: 'card', card: '*1234' }, { account_id: ids.joint }))
    const w = await mountOpen()
    expect(words(w)).toEqual(
      expect.arrayContaining([
        'Revolut CSV · Current · EUR → Revolut EUR',
        'Revolut CSV · Savings · "Test" → ignored',
        '"REWE.de" on Revolut EUR → Rewe · Food › Groceries',
        'Card ****5678 → idbank AMD',
        'ATM withdrawals in EUR → Cash EUR',
        'Fees → Bank fees',
        'Fee on interest (tax withheld) → Taxes',
        'Top-ups from card *1234 → Joint EUR',
      ]),
    )
    expect(words(w)).toHaveLength(8)
  })

  it('STMT-05.14 a rule kept for a savings statement names the statement, which may be a PDF or a CSV', async () => {
    h.tick()
    await h.store.saveRule(
      rule({ type: 'part', part: 'revolut-savings-pdf|Deposit|EUR|Holiday' }, { ignore: true }),
    )
    const w = await mountOpen()
    expect(words(w)).toContain('Revolut savings statement · Deposit · "Holiday" → ignored')
  })

  it("STMT-03.22 a pocket rule kept from a CSV alone names its Current account's statement, so two holders' rules read apart", async () => {
    const { ids } = h
    const pocket = (via: typeof ids.revolut, account: typeof ids.revolut) =>
      h.store.saveRule(
        rule({ type: 'part', part: 'revolut|Deposit|EUR|Rainy day', via }, { account_id: account }),
      )
    await pocket(ids.revolut, ids.rainy)
    await pocket(ids.joint, ids.holiday)
    await h.store.saveRule(
      rule({ type: 'part', part: 'revolut|Current|EUR|' }, { account_id: ids.revolut }),
    )
    const w = await mountOpen()
    expect(words(w)).toEqual(
      expect.arrayContaining([
        'Revolut · Deposit · "Rainy day" · Revolut EUR\'s statement → Rainy day',
        'Revolut · Deposit · "Rainy day" · Joint EUR\'s statement → Holiday',
        'Revolut · Current · EUR → Revolut EUR',
      ]),
    )
    expect(words(w)).toHaveLength(6)
  })

  it('stays folded until opened', async () => {
    const w = await h.mount(ImportRulesList)
    expect(w.find('[data-rule]').exists()).toBe(false)
    expect(w.text()).toContain('Rules (3)')
  })

  it('edits a rule outcome', async () => {
    const w = await mountOpen()
    await w.find('[aria-label="Edit ATM withdrawals in EUR → Cash EUR"]').trigger('click')
    await settle()
    await pick('rule-account-label', 'Joint EUR')
    dialogButton('Save').click()
    await settle()
    expect(words(w)).toContain('ATM withdrawals in EUR → Joint EUR')
    expect(words(w)).not.toContain('ATM withdrawals in EUR → Cash EUR')
    expect(h.store.answers.cash).toEqual({ EUR: h.ids.joint })
  })

  it('answers another account of a part as one rule, not two', async () => {
    await h.store.saveRule(
      rule({ type: 'part', part: 'revolut-csv|Current|EUR|' }, { account_id: h.ids.revolut }),
    )
    const w = await mountOpen()
    await w.find('[aria-label^="Edit Revolut CSV · Current"]').trigger('click')
    await settle()
    await pick('rule-account-label', 'Joint EUR')
    dialogButton('Save').click()
    await settle()
    expect(words(w).filter((t) => t.startsWith('Revolut CSV'))).toEqual([
      'Revolut CSV · Current · EUR → Joint EUR',
    ])
  })

  it('deletes a rule and undoes it', async () => {
    const w = await mountOpen()
    await w.find('[aria-label="Delete Fees → Bank fees"]').trigger('click')
    await settle()
    expect(words(w)).not.toContain('Fees → Bank fees')
    expect(h.store.rules).toHaveLength(2)
    expect(w.text()).toContain('Rule deleted')
    await w.find('[aria-label=Undo]').trigger('click')
    await settle()
    expect(words(w)).toContain('Fees → Bank fees')
    expect(h.store.rules).toHaveLength(3)
    expect(w.find('[aria-label=Undo]').exists()).toBe(false)
  })

  it('adds a card as one of your accounts', async () => {
    const w = await mountOpen()
    await addButton(w).trigger('click')
    await settle()
    const input = document.querySelector('#rule-identifier') as HTMLInputElement
    input.value = '**** 5678'
    input.dispatchEvent(new Event('input'))
    await pick('rule-account-label', 'idbank AMD')
    dialogButton('Save').click()
    await settle()
    const saved = h.store.rules.find((r) => r.pattern.type === 'identifier')
    expect(saved?.pattern).toEqual({ type: 'identifier', identifier: '****5678' })
    expect(saved?.outcome).toEqual({ account_id: h.ids.idbank })
    expect(words(w)).toContain('Card ****5678 → idbank AMD')
  })

  it('refuses an identifier that is neither a card nor an IBAN', async () => {
    const w = await mountOpen()
    await addButton(w).trigger('click')
    await settle()
    const input = document.querySelector('#rule-identifier') as HTMLInputElement
    input.value = 'hello'
    input.dispatchEvent(new Event('input'))
    dialogButton('Save').click()
    await settle()
    expect(document.querySelector('[data-refusal]')?.textContent).toContain('IBAN')
    expect(h.store.rules.some((r) => r.pattern.type === 'identifier')).toBe(false)
  })
})
