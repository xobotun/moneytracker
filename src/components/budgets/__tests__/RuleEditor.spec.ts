import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import type { ShortId } from '@/db/shortId'
import { ANY_TRANSACTION } from '@/aggregation/rule'
import type { RuleNode } from '@/aggregation/types'
import { button, pageText, settle, type } from '@/components/tags/__tests__/dom'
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
  it('a condition reads when, then not', async () => {
    const w = await edit(allOf(tagCondition(h.ids.food)))
    const word = () => document.querySelector('[data-not="0"]')!
    expect(word().textContent?.trim()).toBe('when')
    expect(word().getAttribute('role')).toBe('switch')
    expect(word().getAttribute('aria-checked')).toBe('false')
    expect(document.querySelector('[data-condition="0"] label')).toBeNull()
    ;(word() as HTMLElement).click()
    await settle()
    expect(word().textContent?.trim()).toBe('not')
    expect(word().getAttribute('aria-checked')).toBe('true')
    expect(ruleOf(w)).toEqual(allOf(tagCondition(h.ids.food, true)))
  })

  it('a new block opens with Pick a condition…, empty until one is picked', async () => {
    const w = await edit(allOf(tagCondition(h.ids.food)))
    await press('data-add-block')
    const placeholder = document.querySelector<HTMLButtonElement>('[data-empty-block="1"]')!
    expect(placeholder.textContent?.trim()).toBe('Pick a condition…')
    expect(ruleOf(w)).toEqual(
      allOf(tagCondition(h.ids.food), { type: 'any', negated: false, children: [] }),
    )
    // The block's head reads "any of", then "not any of".
    const head = document.querySelector<HTMLElement>('[data-not="1"]')!
    expect(head.textContent?.trim()).toBe('any of')
    head.click()
    await settle()
    expect(head.textContent?.trim()).toBe('not any of')
    // The placeholder opens the picker on that block; the block then holds the condition.
    placeholder.click()
    await settle()
    await type('condition-search', 'work')
    button('Tag #work').click()
    await settle()
    expect(document.querySelector('[data-empty-block]')).toBeNull()
    expect(ruleOf(w)).toEqual(
      allOf(tagCondition(h.ids.food), {
        type: 'any',
        negated: true,
        children: [tagCondition(h.ids.work)],
      }),
    )
  })

  it('names the empty block it refuses, the first one by the given id', async () => {
    await h.mount(RuleEditor, {
      props: {
        modelValue: allOf(
          tagCondition(h.ids.food),
          { type: 'any', negated: false, children: [] },
          { type: 'any', negated: false, children: [] },
        ),
        owner: null,
        labelledby: 'rule-label',
        refuseEmpty: true,
        emptyId: 'first-empty',
      },
    })
    expect(document.querySelectorAll('[data-empty-refusal]')).toHaveLength(2)
    expect(document.querySelector('[data-empty-refusal]')?.textContent?.trim()).toBe(
      'This block is empty: add a condition or remove it.',
    )
    expect(document.querySelector('[data-empty-block="1"]')!.id).toBe('first-empty')
    expect(document.querySelector('[data-empty-block="2"]')!.id).not.toBe('first-empty')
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
    expect(pageText()).toContain('any of')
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
    document.querySelector<HTMLElement>('[data-not="1"]')!.click()
    await settle()
    expect(ruleOf(w)).toEqual(allOf(tagCondition(h.ids.food), block(true)))
    expect(document.querySelector('[data-rule-summary]')?.textContent?.trim()).toBe(
      'Food, but not (#work or on Wallet)',
    )
    // A condition inside it has its own too.
    document.querySelector<HTMLElement>('[data-not="1-0"]')!.click()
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

  /** The picker's option of a budget, by its name ("Budget Food's rule"); null when not listed. */
  const budgetOption = (name: string) =>
    document.querySelector<HTMLButtonElement>(`[aria-label="Budget ${name}'s rule"]`)

  it('a budget that would loop is listed, disabled, with why', async () => {
    // Eating out's rule names Food's: Food's rule may not name Eating out's.
    const eatingOut = h.store.view(h.ids.eatingOut)!.shown!.period
    await h.store.changeSettings(
      h.ids.eatingOut,
      (s) => ({ ...s, rule: allOf({ type: 'budget', id: h.ids.foodBudget, negated: false }) }),
      'all_history',
      eatingOut,
    )
    const w = await edit(allOf(tagCondition(h.ids.food)), h.ids.foodBudget)
    await press('data-add-condition')
    await type('condition-search', 'Eat')
    const looping = budgetOption('Eating out')
    expect(looping).not.toBeNull()
    expect(looping!.disabled).toBe(true)
    const why = document.getElementById(looping!.getAttribute('aria-describedby') ?? '')
    expect(why?.textContent?.trim()).toBe('would count Food itself')
    // Disabled, yet readable: it keeps full opacity (the browser's 0.6 left about 2.2:1) and a
    // grey that holds 4.5:1; the reason line is the same legible grey, spaced from the next row.
    expect(looping!.className).toContain('disabled:opacity-100!')
    expect(looping!.className).toContain('disabled:text-gray-600')
    expect(why?.className).toContain('text-gray-600')
    expect(why?.className).toContain('mb-2')
    looping!.click()
    await settle()
    expect(w.emitted('update:modelValue')).toBeUndefined()
    expect(ruleOf(w)).toEqual(allOf(tagCondition(h.ids.food)))
    // The picker stays open for another pick; Work money's rule is fine and not disabled.
    await type('condition-search', 'Work')
    // A budget wears its rule's first tag's look: #work's icon.
    expect(budgetOption('Work money')!.querySelector('.pi-hashtag')).not.toBeNull()
    expect(budgetOption('Work money')!.disabled).toBe(false)
    expect(budgetOption('Work money')!.getAttribute('aria-describedby')).toBeNull()
    budgetOption('Work money')!.click()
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
    expect(budgetOption('Food')).toBeNull()
    expect(button('Category Food')).toBeTruthy()
  })

  it("budget items read Food's rule, never the category's name", async () => {
    await edit(allOf(tagCondition(h.ids.work)))
    await press('data-add-condition')
    await type('condition-search', 'Food')
    const item = budgetOption('Food')
    expect(item).not.toBeNull()
    expect(item!.textContent?.trim()).toBe("Food's rule")
    expect(item!.disabled).toBe(false)
    expect(button('Category Food').textContent?.trim()).toBe('Food')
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
