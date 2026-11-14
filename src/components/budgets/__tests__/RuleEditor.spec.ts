import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import type { ShortId } from '@/db/shortId'
import { ANY_TRANSACTION } from '@/aggregation/rule'
import type { RuleNode } from '@/aggregation/types'
import { button, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import { useTagsStore } from '@/stores/tags'
import RuleEditor from '../RuleEditor.vue'
import { held } from './dbInitMock'
import { allOf, setupHarness, tagCondition, teardownHarness, type Harness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => teardownHarness(h))

/** The editor over `rule`, its model following what it emits, as a form binds it. */
async function edit(rule: RuleNode, owner: ShortId | null = null): Promise<VueWrapper> {
  const w: VueWrapper = await h.mount(RuleEditor, {
    props: {
      modelValue: rule,
      owner,
      labelledby: 'rule-label',
      'onUpdate:modelValue': (next: RuleNode) => w.setProps({ modelValue: next }),
    },
  })
  return w
}

/** The rule the editor holds now. */
const ruleOf = (w: VueWrapper) => (w.props() as { modelValue: RuleNode }).modelValue

/** Clicks the element marked `attr` for the block at `path` ('' is the root, '1-0' a nested one). */
async function press(attr: string, path = '') {
  const found = document.querySelector<HTMLButtonElement>(`[${attr}="${path}"]`)
  if (!found) throw new Error(`nothing marked ${attr}="${path}"`)
  found.click()
  await settle()
}

/** Adds the condition named `option` ("Category Food") to the block at `path`, searching for `query`. */
async function pickCondition(query: string, option: string, path = '') {
  await press('data-add-condition', path)
  await type('condition-search', query)
  button(option).click()
  await settle()
}

describe('RuleEditor', () => {
  it('"not" reads as part of the rule only while its switch is on', async () => {
    await edit(allOf(tagCondition(h.ids.food)))
    const not = () => document.querySelector('[data-condition="0"] label')!
    expect(not().textContent?.trim()).toBe('not')
    expect(not().className).toContain('text-gray-500')
    document.querySelector<HTMLInputElement>('[data-not="0"]')!.click()
    await settle()
    expect(not().className).not.toContain('text-gray-500')
    expect(not().className).toContain('font-semibold')
  })

  it('picking a category replaces Any transaction', async () => {
    const w = await edit(ANY_TRANSACTION)
    expect(pageText()).toContain('Count transactions that match all of:')
    expect(pageText()).toContain('Any transaction')
    await pickCondition('Foo', 'Category Food')
    expect(ruleOf(w)).toEqual(allOf(tagCondition(h.ids.food)))
    // The picker closed; the summary follows, shown as derived.
    expect(document.querySelectorAll('[role=dialog]')).toHaveLength(0)
    const summary = document.querySelector<HTMLElement>('[data-rule-summary]')!
    expect(summary.textContent?.trim()).toBe('Food')
    expect(summary.title).toBe('Worked out from the rule')
    expect(summary.className).toContain('opacity-80')
    // Removing it brings Any transaction back.
    button('Remove Food').click()
    await settle()
    expect(ruleOf(w)).toEqual(ANY_TRANSACTION)
  })

  it('takes a heading of its own instead of the budget wording', async () => {
    await h.mount(RuleEditor, {
      props: {
        modelValue: allOf(tagCondition(h.ids.salary)),
        owner: null,
        labelledby: 'rule-label',
        heading: 'The salary is the first transaction that matches',
      },
    })
    expect(pageText()).toContain('The salary is the first transaction that matches all of:')
    expect(pageText()).not.toContain('Count transactions')
  })

  it('a block nests with its own not', async () => {
    const w = await edit(allOf(tagCondition(h.ids.food)))
    await press('data-add-block')
    expect(ruleOf(w)).toEqual(
      allOf(tagCondition(h.ids.food), { type: 'any', negated: false, children: [] }),
    )
    expect(pageText()).toContain('any of:')
    await pickCondition('work', 'Tag #work', '1')
    await pickCondition('Wal', 'Account Wallet', '1')
    const block = (negated: boolean): RuleNode => ({
      type: 'any',
      negated,
      children: [tagCondition(h.ids.work), { type: 'account', id: h.ids.wallet, negated: false }],
    })
    expect(ruleOf(w)).toEqual(allOf(tagCondition(h.ids.food), block(false)))
    // The block's conditions sit one level in.
    const nested = document.querySelector<HTMLElement>('[data-condition="1-0"]')!
    expect(nested.style.getPropertyValue('--level')).toBe('1')
    expect(
      document
        .querySelector<HTMLElement>('[data-condition="0"]')!
        .style.getPropertyValue('--level'),
    ).toBe('0')
    // Its own "not".
    input(document.querySelector('[data-not="1"]')!.id).click()
    await settle()
    expect(ruleOf(w)).toEqual(allOf(tagCondition(h.ids.food), block(true)))
    expect(document.querySelector('[data-rule-summary]')?.textContent?.trim()).toBe(
      'Food, but not (#work or on Wallet)',
    )
    // A condition inside it has its own too.
    input(document.querySelector('[data-not="1-0"]')!.id).click()
    await settle()
    expect((ruleOf(w) as { children: RuleNode[] }).children[1]).toMatchObject({
      negated: true,
      children: [
        { type: 'tag', negated: true },
        { type: 'account', negated: false },
      ],
    })
    // Blocks nest down to MAX_DEPTH: the root is depth 1, so depth 4 offers no further block.
    await press('data-add-block', '1')
    await press('data-add-block', '1-2')
    expect(document.querySelector('[data-add-block="1-2-0"]')).toBeNull()
    expect(document.querySelector('[data-add-condition="1-2-0"]')).not.toBeNull()
  })

  it('refuses a budget whose rule names this one', async () => {
    // Eating out's rule names Food's: Food's rule may not name Eating out's.
    const eatingOut = h.store.view(h.ids.eatingOut)!.shown!.period
    await h.store.changeSettings(
      h.ids.eatingOut,
      (s) => ({ ...s, rule: allOf({ type: 'budget', id: h.ids.foodBudget, negated: false }) }),
      'all_history',
      eatingOut,
    )
    const w = await edit(allOf(tagCondition(h.ids.food)), h.ids.foodBudget)
    await pickCondition('Eat', 'Budget Eating out')
    expect(pageText()).toContain(
      "A budget's rule cannot count the budget itself: Food → Eating out → Food.",
    )
    expect(w.emitted('update:modelValue')).toBeUndefined()
    expect(ruleOf(w)).toEqual(allOf(tagCondition(h.ids.food)))
    // The picker stays open for another pick; Work money's rule is fine.
    await type('condition-search', 'Work')
    // A budget wears its rule's first tag's look: #work's icon.
    expect(button('Budget Work money').querySelector('.pi-hashtag')).not.toBeNull()
    button('Budget Work money').click()
    await settle()
    expect(ruleOf(w)).toEqual(
      allOf(tagCondition(h.ids.food), { type: 'budget', id: h.ids.workMoney, negated: false }),
    )
    expect(document.querySelector('[data-condition="1"]')?.textContent).toContain(
      "Work money's rule",
    )
    expect(document.querySelector('[data-condition="1"] .pi-hashtag')).not.toBeNull()
    // The budget's own rule is not offered.
    await press('data-add-condition')
    await type('condition-search', 'Food')
    expect(() => button('Budget Food')).toThrow()
    expect(button('Category Food')).toBeTruthy()
  })

  it('a deleted tag shows struck through', async () => {
    h.tick()
    const snacks = (await held.tags!.create({ kind: 'category', name: 'Snacks' })).id
    await held.tags!.softDelete(snacks)
    await useTagsStore().load()
    await edit(allOf(tagCondition(snacks), tagCondition(h.ids.food)))
    const label = document.querySelector<HTMLElement>('[data-condition="0"] [data-label]')!
    expect(label.textContent).toBe('Snacks')
    expect(label.className).toContain('line-through')
    expect(document.querySelector('[data-condition="0"]')?.textContent).toContain('(deleted)')
    const live = document.querySelector<HTMLElement>('[data-condition="1"] [data-label]')!
    expect(live.className).not.toContain('line-through')
    expect(document.querySelector('[data-rule-summary]')?.textContent?.trim()).toBe(
      'Snacks (deleted) and Food',
    )
    // A deleted tag is never offered.
    await press('data-add-condition')
    await type('condition-search', 'Snacks')
    expect(() => button('Category Snacks')).toThrow()
  })
})
