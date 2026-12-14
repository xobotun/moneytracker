import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import { asShortId } from '@/db/shortId'
import { eurTotal } from '@/budgets/__tests__/fixtures'
import type { BudgetImpact } from '@/budgets/tagHistory'
import RewriteHistoryField, { REWRITE_HISTORY, rewriteTyped } from '../RewriteHistoryField.vue'

// The list reads only the budgets' names from the store.
vi.mock('@/stores/budgets', () => ({
  useBudgetsStore: () => ({ budgets: [{ id: 'weekly', name: 'Weekly food' }] }),
}))

let pinia: Pinia
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 14, 12, 0, 0))
  pinia = createPinia()
  setActivePinia(pinia)
  return () => vi.useRealTimers()
})

const IMPACTS: BudgetImpact[] = [
  {
    budget_id: asShortId('weekly'),
    periods: [
      {
        period: { start: '2026-11-02', end: '2026-11-08', cut_short: false, full_days: 7, estimated: false },
        currency: 'EUR',
        before: eurTotal(10),
        after: eurTotal(0),
      },
    ],
  },
]

function show(props: Record<string, unknown>, slots: Record<string, string> = {}) {
  return mount(RewriteHistoryField, {
    props: { inputId: 'confirm', typed: '', why: 'w', ...props },
    slots,
    global: { plugins: [pinia, PrimeVue] },
  })
}

describe('RewriteHistoryField', () => {
  it('BUDGET-05.9 takes exactly "rewrite history", nothing else', () => {
    expect(REWRITE_HISTORY).toBe('rewrite history')
    expect(rewriteTyped('rewrite history')).toBe(true)
    for (const almost of ['Rewrite history', 'rewrite history ', ' rewrite history', 'rewrite  history', ''])
      expect(rewriteTyped(almost), almost).toBe(false)
  })

  it('BUDGET-05.10 shows why the words are needed and describes the field by it', () => {
    const w = show({ why: 'Why you type it: closed periods change.' })
    const why = w.get('[data-rewrite-why]')
    expect(why.text()).toBe('Why you type it: closed periods change.')
    expect(w.get('input#confirm').attributes('aria-describedby')).toBe(why.attributes('id'))
  })

  it('BUDGET-05.9 labels its field and hands the text typed to its owner', async () => {
    const w = show({ label: 'Type rewrite history to start it anyway.', why: 'w' })
    expect(w.get('label').attributes('for')).toBe('confirm')
    expect(w.get('label').text()).toBe('Type rewrite history to start it anyway.')
    await w.get('input#confirm').setValue('rewrite history')
    expect(w.emitted('update:typed')).toEqual([['rewrite history']])
  })

  it('BUDGET-05.9 lists the closed periods after its intro, and nothing when there are none', () => {
    const listed = show({ impacts: IMPACTS, why: 'w' })
    expect(listed.text()).toContain('This changes what these budgets counted in periods that have ended:')
    expect(listed.find('[aria-label="Budgets whose past changes"]').text()).toContain('Weekly food')
    const empty = show({})
    expect(empty.find('[aria-label="Budgets whose past changes"]').exists()).toBe(false)
    expect(empty.text()).not.toContain('This changes')
    // The default label, for a save.
    expect(empty.get('label').text()).toBe('Type rewrite history to save it anyway.')
  })

  it('BUDGET-05.9 leaves the intro out when the caller words it, and takes a label with markup', () => {
    const w = show({ impacts: IMPACTS, intro: null }, { default: '<b>Rewrite history:</b> type it.' })
    expect(w.text()).not.toContain('This changes')
    expect(w.find('[aria-label="Budgets whose past changes"]').exists()).toBe(true)
    expect(w.get('label b').text()).toBe('Rewrite history:')
  })
})
