import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { config } from '@vue/test-utils'
import type { PeriodRange } from '@/budgets/types'
import type { ChangeScope } from '@/budgets/versions'
import { button, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import ChangeScopeDialog from '../ChangeScopeDialog.vue'
import type { NotePart } from '../budgetForm'
import { setupHarness, teardownHarness, type Harness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => teardownHarness(h))

const NOVEMBER: PeriodRange = {
  start: '2026-11-01',
  end: '2026-11-30',
  cut_short: false,
  full_days: 30,
  estimated: false,
}

function ask(period: PeriodRange = NOVEMBER, notes?: (scope: ChangeScope) => NotePart[][]) {
  return h.mount(ChangeScopeDialog, {
    props: { visible: true, period, what: "Food's settings", notes },
  })
}

const radio = (scope: string) => input(`change-scope-${scope}`)

describe('ChangeScopeDialog', () => {
  it('preselects from this period on and emits it', async () => {
    const w = await ask()
    expect(pageText()).toContain("Change Food's settings")
    expect(radio('from_this').checked).toBe(true)
    button('Apply').click()
    await settle()
    expect(w.emitted('confirm')).toEqual([['from_this']])
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('offers only the scopes given', async () => {
    const w = await h.mount(ChangeScopeDialog, {
      props: {
        visible: true,
        period: NOVEMBER,
        what: "Food's group",
        scopes: ['from_this', 'all_history'],
      },
    })
    expect(document.querySelector('#change-scope-from_next')).toBeNull()
    expect(document.querySelector('#change-scope-this_only')).toBeNull()
    expect(radio('from_this').checked).toBe(true)
    button('Apply').click()
    await settle()
    expect(w.emitted('confirm')).toEqual([['from_this']])
  })

  it('emits the scope picked', async () => {
    const w = await ask()
    radio('this_only').click()
    await settle()
    button('Apply').click()
    await settle()
    expect(w.emitted('confirm')).toEqual([['this_only']])
  })

  it('All history puts the cursor in the rewrite history field', async () => {
    // With real transitions: a Dialog moves the focus in once it has entered.
    const stubs = config.global.stubs
    config.global.stubs = { ...stubs, transition: false }
    try {
      await ask()
      radio('all_history').click()
      await settle()
      button('Apply').click()
      await settle()
      expect(document.activeElement).toBe(input('rewrite-history'))
    } finally {
      config.global.stubs = stubs
    }
  })

  it('names the dates of each choice', async () => {
    await ask()
    const text = pageText()
    expect(text).toContain('From this period on (from 1 Nov)')
    expect(text).toContain('From the next period on (from 1 Dec)')
    expect(text).toContain('This period only (1 Nov – 30 Nov)')
    expect(text).toContain('All history')
  })

  it('disables the next-period choices for an open-ended period', async () => {
    await ask({ ...NOVEMBER, end: null, full_days: null })
    expect(radio('from_this').disabled).toBe(false)
    expect(radio('from_this').checked).toBe(true)
    expect(radio('from_next').disabled).toBe(true)
    expect(radio('this_only').disabled).toBe(true)
    expect(radio('all_history').disabled).toBe(false)
    expect(pageText()).toContain('This period has no end, so there is no next period.')
  })

  it('counts a period with no end from today, and says so', async () => {
    // Final review L4: such a period is all a budget with no period has.
    await ask({ ...NOVEMBER, start: '2026-01-01', end: null, full_days: null })
    expect(pageText()).toContain('From today on (from 14 Nov)')
    expect(pageText()).not.toContain('From this period on')
    // One starting later counts from its start.
    await ask({ ...NOVEMBER, start: '2026-12-01', end: null, full_days: null })
    expect(pageText()).toContain('From this period on (from 1 Dec)')
  })

  it('shows the notes for the chosen scope', async () => {
    const note = 'A change on 1 Dec still sets the rule.'
    await ask(NOVEMBER, (s) => (s === 'all_history' ? [] : [[note]]))
    expect(pageText()).toContain(note)
    radio('all_history').click()
    await settle()
    expect(pageText()).not.toContain(note)
  })

  it('"All history" asks for rewrite history, typed exactly', async () => {
    const w = await ask()
    radio('all_history').click()
    await settle()
    button('Apply').click()
    await settle()
    expect(w.emitted('confirm')).toBeUndefined()
    expect(pageText()).toContain('Type rewrite history')
    const confirm = () => button('Rewrite history')
    expect(confirm().disabled).toBe(true)
    for (const almost of ['Rewrite history', 'rewrite history ', 'rewrite  history']) {
      await type('rewrite-history', almost)
      expect(confirm().disabled, almost).toBe(true)
    }
    await type('rewrite-history', 'rewrite history')
    expect(confirm().disabled).toBe(false)
    confirm().click()
    await settle()
    expect(w.emitted('confirm')).toEqual([['all_history']])
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('backs out of rewriting history to the choices', async () => {
    const w = await ask()
    radio('all_history').click()
    await settle()
    button('Apply').click()
    await settle()
    button('Back').click()
    await settle()
    expect(w.emitted('confirm')).toBeUndefined()
    expect(radio('all_history').checked).toBe(true)
    expect(document.getElementById('rewrite-history')).toBeNull()
  })

  it('Cancel emits nothing', async () => {
    const w = await ask()
    button('Cancel').click()
    await settle()
    expect(w.emitted('confirm')).toBeUndefined()
    expect(w.emitted('update:visible')).toEqual([[false]])
  })
})
