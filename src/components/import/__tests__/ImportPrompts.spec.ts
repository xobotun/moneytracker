import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as vh } from 'vue'
import { primeIcon } from '@/icons/sets'
import { csv, row } from '@/import/__tests__/csvFixtures'
import type { PromptKey } from '@/import/types'
import { useImportStore } from '@/stores/importReview'
import { choose, input, pageText, settle } from '@/components/tags/__tests__/dom'
import ImportPrompts from '../ImportPrompts.vue'
import ReviewList from '../ReviewList.vue'
import {
  cardPayment,
  CURRENT_PART,
  RAINY_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

/** The questions as the page gives them: the store's prompts, followed as they change. */
const Host = defineComponent({
  setup() {
    const store = useImportStore()
    return () => vh(ImportPrompts, { prompts: store.prompts })
  },
})

/** The questions above the review and the review's list, as the page shows them. */
const Page = defineComponent({
  emits: ['open'],
  setup(_, { emit }) {
    const store = useImportStore()
    return () =>
      vh('div', [
        vh(ImportPrompts, { prompts: store.prompts }),
        store.review === null
          ? null
          : vh(ReviewList, { review: store.review, onOpen: (ref: string) => emit('open', ref) }),
      ])
  },
})

/** Forgets the answer a first-time question was given in the harness's seed. */
async function forget(type: 'fee' | 'tax' | 'cash'): Promise<void> {
  const rule = h.store.rules.find((r) => r.pattern.type === type)!
  await h.store.removeRule(rule.id)
}

/** Picks a category in the picker `id` by typing `query` and Enter, as the dialog's specs do. */
async function pickCategory(id: string, query: string): Promise<void> {
  input(id).focus()
  await settle()
  input(id).value = query
  input(id).dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  const at = document.activeElement ?? document.body
  // Vue ignores an event stamped at or before the instant its listener was attached; the clock is frozen.
  h.tick()
  at.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }),
  )
  await settle()
}

const ids = () =>
  [...document.querySelectorAll('[data-prompt] label')].map((l) => l.textContent!.trim())
const keys = (prompts: readonly PromptKey[]) => prompts.map((p) => p.kind)

describe('ImportPrompts', () => {
  it('asks for the fee category when a line needs it, and the line unlocks', async () => {
    await forget('fee')
    const file = await h.drop(
      csv(cardPayment('Corner Shop', '2026-11-07 18:30:20', '-14.78', { Fee: '0.15' })),
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    expect(h.store.prompts).toEqual([{ kind: 'fee' }])
    const line = () => h.store.review!.lines[0]!
    expect(line().missing).toContain('fee_category')
    await h.mount(Host)
    expect(ids()).toEqual(['Which category do fees go to?'])
    await pickCategory('import-prompt-fee', 'Bank')
    expect(h.store.prompts).toEqual([])
    expect(line().missing).not.toContain('fee_category')
    expect(ids()).toEqual([])
    expect(h.store.answers.fee).toBe(h.ids.fees)
  })

  it('asks for the category of moves between your own accounts, and the pair unlocks', async () => {
    const file = await h.drop(
      csv(
        row({
          Type: 'Transfer',
          Description: 'To EUR Rainy day',
          'Started Date': '2026-11-06 09:00:00',
          'Completed Date': '2026-11-06 09:00:00',
          Amount: '-200.00',
        }),
        row({
          Type: 'Transfer',
          Product: 'Deposit',
          Description: 'To EUR Rainy day',
          'Started Date': '2026-11-06 09:00:00',
          'Completed Date': '2026-11-06 09:00:00',
          Amount: '200.00',
        }),
      ),
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    await h.store.answerPart(file.id, RAINY_PART, { account_id: h.ids.rainy })
    expect(keys(h.store.prompts)).toContain('transfer_category')
    await h.mount(Host)
    expect(pageText()).toContain('Which category do moves between your own accounts go to?')
    const waiting = h.store.review!.lines.filter((l) => l.missing.includes('transfer_category'))
    expect(waiting.length).toBeGreaterThan(0)
    await pickCategory('import-prompt-transfer_category', 'Savings')
    expect(keys(h.store.prompts)).not.toContain('transfer_category')
    expect(h.store.answers.transfer).toBe(h.ids.savings)
    expect(h.store.review!.lines.filter((l) => l.missing.includes('transfer_category'))).toEqual([])
  })

  it('offers no "Create" for a category that does not exist: a first-time question cannot save one', async () => {
    await h.mount(ImportPrompts, { props: { prompts: [{ kind: 'fee' }] } })
    input('import-prompt-fee').focus()
    await settle()
    input('import-prompt-fee').value = 'A category nobody made'
    input('import-prompt-fee').dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(document.body.textContent).not.toContain('Create “A category nobody made”')
  })

  it('shows nothing while no question is open', async () => {
    const w = await h.mount(ImportPrompts, { props: { prompts: [] } })
    expect(w.find('[data-prompt]').exists()).toBe(false)
    expect(w.text()).toBe('')
  })

  it('offers only the cash accounts in the currency for the cash question', async () => {
    const accounts = (await import('@/stores/accounts')).useAccountsStore()
    await accounts.create({
      name: 'Cash USD',
      balance: { value: 0, scale: 2, currency: 'USD' },
      tags: [],
      colour: '#3b82f6',
      icon: primeIcon('wallet'),
      grouping_id: null,
      is_cash: true,
    })
    await h.mount(ImportPrompts, { props: { prompts: [{ kind: 'cash', currency: 'EUR' }] } })
    ;(input('import-prompt-cash-EUR').closest('.p-select') as HTMLElement).click()
    await settle()
    const offered = [...document.querySelectorAll('.p-select-overlay [role=option]')].map((o) =>
      o.textContent!.trim(),
    )
    expect(offered).toEqual(['Accounts', 'Cash EUR'])
  })

  it('asks which cash account ATM withdrawals in a currency go to', async () => {
    await forget('cash')
    const file = await h.drop(
      csv(
        row({
          Type: 'ATM',
          Description: 'Cash withdrawal at Main Street',
          'Started Date': '2026-11-06 09:00:00',
          'Completed Date': '2026-11-06 09:00:00',
          Amount: '-50.00',
        }),
      ),
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    expect(h.store.prompts).toEqual([{ kind: 'cash', currency: 'EUR' }])
    await h.mount(Host)
    expect(ids()).toEqual(['Which cash account do ATM withdrawals in EUR go to?'])
    await choose('import-prompt-cash-EUR', 'Cash EUR')
    await settle()
    expect(h.store.answers.cash).toEqual({ EUR: h.ids.cash })
    expect(h.store.prompts).toEqual([])
  })

  it('STAGE-07.8 a line that waits for the tax question names it, its button focuses the question, and one answer frees every such line', async () => {
    await forget('tax')
    const interest = (day: string) =>
      row({
        Type: 'Interest',
        Description: `Net interest paid to 'Trip fund' for Nov ${day}, 2026`,
        'Started Date': `2026-11-0${day} 03:10:00`,
        'Completed Date': `2026-11-0${day} 03:10:00`,
        Amount: '0.31',
        Fee: '0.01',
      })
    const file = await h.drop(csv(interest('2'), interest('3'), interest('4')))
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const [first, second, third] = [0, 1, 2].map((i) => `${file.id}:${i}`) as [string, string, string]
    await h.store.keep(first, h.editOf(h.lineOf(first), h.ids.interest), { always: false })
    const opened: string[] = []
    await h.mount(Page, { props: { onOpen: (ref: string) => opened.push(ref) } })
    // The question, as the bank labels the part (STAGE-07.9).
    expect(ids()).toEqual(['Which category does the fee on interest (tax withheld) go to?'])
    const rowOf = (ref: string) => document.querySelector<HTMLElement>(`[data-ref="${ref}"]`)!
    for (const ref of [second, third]) {
      expect(rowOf(ref).querySelector('[data-why]')!.textContent).toBe(
        'Waits for the question above the review: “Which category does the fee on interest (tax withheld) go to?” One answer there frees every line that waits for it.',
      )
    }
    const go = rowOf(second).querySelector<HTMLButtonElement>('[data-go-to-question]')
    expect(go).not.toBeNull()
    expect(go!.getAttribute('aria-label')).toBe(
      'Go to the question: Which category does the fee on interest (tax withheld) go to?',
    )
    // Vue ignores an event stamped at or before the instant its listener was attached; the clock is frozen.
    h.tick()
    go!.click()
    await settle()
    expect(document.activeElement).toBe(input('import-prompt-tax'))
    // The button goes to the question; it does not open the line's dialog.
    expect(opened).toEqual([])
    await pickCategory('import-prompt-tax', 'Taxes')
    expect(h.store.prompts).toEqual([])
    for (const ref of [second, third]) {
      expect(h.lineOf(ref)).toMatchObject({ group: 'new', missing: [] })
      expect(rowOf(ref).querySelector('[data-go-to-question]')).toBeNull()
    }
  })
})
