import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { config } from '@vue/test-utils'
import type { BudgetImpact } from '@/budgets/tagHistory'
import type { PeriodRange } from '@/budgets/types'
import type { ChangeScope } from '@/budgets/versions'
import { EUR, eurTotal } from '@/budgets/__tests__/fixtures'
import { formatMoney } from '@/format/currency'
import { useLayoutStore } from '@/stores/layout'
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

  it('BUDGET-05.10 the all-history confirmation says why rewrite history is needed', async () => {
    await ask()
    radio('all_history').click()
    await settle()
    button('Apply').click()
    await settle()
    const why = document.querySelector('[data-rewrite-why]')
    expect(why?.textContent).toContain('Why you type it')
    expect(why?.textContent).toContain('have already ended, including those of budgets below')
    expect(why?.id).toBe('rewrite-history-why')
    expect(document.getElementById('rewrite-history')?.getAttribute('aria-describedby')).toBe('rewrite-history-why')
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

  describe('BUDGET-05.9 a choice that changes closed periods', () => {
    /** Food's October, 430.00 € → 380.00 €, changed by every choice but "from the next period on". */
    const impactOf = (scope: ChangeScope): BudgetImpact[] =>
      scope === 'from_next'
        ? []
        : [
            {
              budget_id: h.ids.foodBudget,
              periods: [
                {
                  period: { ...NOVEMBER, start: '2026-10-01', end: '2026-10-31', full_days: 31 },
                  currency: 'EUR',
                  before: eurTotal(430),
                  after: eurTotal(380),
                },
              ],
            },
          ]
    const listed = () => document.querySelector('[aria-label="Budgets whose past changes"]')
    function askWithImpact() {
      return h.mount(ChangeScopeDialog, {
        props: { visible: true, period: NOVEMBER, what: "Food's settings", impactOf },
      })
    }

    it('BUDGET-05.9 lists the closed periods under the choice picked, and none for one that changes none', async () => {
      await askWithImpact()
      expect(listed()?.textContent).toContain('Food')
      expect(listed()?.textContent).toContain(formatMoney(EUR(430)))
      expect(listed()?.textContent).toContain(formatMoney(EUR(380)))
      radio('from_next').click()
      await settle()
      expect(listed()).toBeNull()
    })

    it('BUDGET-05.9 a choice with changes needs rewrite history typed, and emits that choice', async () => {
      const w = await askWithImpact()
      button('Apply').click()
      await settle()
      expect(w.emitted('confirm')).toBeUndefined()
      expect(pageText()).toContain('Periods that have ended change with it')
      expect(listed()?.textContent).toContain(formatMoney(EUR(380)))
      const confirm = () => button('Rewrite history')
      expect(confirm().disabled).toBe(true)
      await type('rewrite-history', 'rewrite history')
      confirm().click()
      await settle()
      expect(w.emitted('confirm')).toEqual([['from_this']])
    })

    it.each([
      'Rewrite history',
      'REWRITE HISTORY',
      'rewrite history ',
      ' rewrite history',
      'rewrite  history',
      'rewrite histor',
    ])(
      'BUDGET-05.9 the typed step accepts only "rewrite history" exactly, not %j',
      async (near) => {
        const w = await askWithImpact()
        button('Apply').click()
        await settle()
        await type('rewrite-history', near)
        expect(button('Rewrite history').disabled).toBe(true)
        button('Rewrite history').click()
        await settle()
        expect(w.emitted('confirm')).toBeUndefined()
        await type('rewrite-history', 'rewrite history')
        expect(button('Rewrite history').disabled).toBe(false)
      },
    )

    it('BUDGET-05.9 Back from the typed step, then Cancel, emit nothing', async () => {
      const w = await askWithImpact()
      button('Apply').click()
      await settle()
      await type('rewrite-history', 'rewrite history')
      button('Back').click()
      await settle()
      expect(w.emitted('confirm')).toBeUndefined()
      button('Cancel').click()
      await settle()
      expect(w.emitted('confirm')).toBeUndefined()
    })

    it('BUDGET-05.9 a choice with no changes saves as picked', async () => {
      const w = await askWithImpact()
      radio('from_next').click()
      await settle()
      button('Apply').click()
      await settle()
      expect(w.emitted('confirm')).toEqual([['from_next']])
    })

    it('BUDGET-05.9 all history keeps its typed step and lists the changes too', async () => {
      const w = await askWithImpact()
      radio('all_history').click()
      await settle()
      button('Apply').click()
      await settle()
      expect(pageText()).toContain('Every period, past ones included')
      expect(listed()?.textContent).toContain(formatMoney(EUR(380)))
      await type('rewrite-history', 'rewrite history')
      button('Rewrite history').click()
      await settle()
      expect(w.emitted('confirm')).toEqual([['all_history']])
    })

    it('BUDGET-05.9 a choice whose save would be refused lists nothing', async () => {
      const w = await h.mount(ChangeScopeDialog, {
        props: {
          visible: true,
          period: NOVEMBER,
          what: "Food's settings",
          impactOf: () => {
            throw new Error('refused')
          },
        },
      })
      expect(listed()).toBeNull()
      button('Apply').click()
      await settle()
      expect(w.emitted('confirm')).toEqual([['from_this']])
    })
  })

  it('Cancel emits nothing', async () => {
    const w = await ask()
    button('Cancel').click()
    await settle()
    expect(w.emitted('confirm')).toBeUndefined()
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  describe('the title and the line before the buttons (UX fixes C4)', () => {
    const title = () => document.querySelector('.p-dialog-title')?.textContent?.trim()
    const consequence = () =>
      document.querySelector('[data-consequence]')?.textContent?.replace(/\s+/g, ' ').trim()

    it('the title names what changed, several joined by "; "', async () => {
      await h.mount(ChangeScopeDialog, {
        props: {
          visible: true,
          period: NOVEMBER,
          what: "Food's settings",
          changes: [['Limit ', EUR(150), ' → ', EUR(250)], ['Pace: even → free']],
        },
      })
      expect(title()).toBe(
        `Limit ${formatMoney(EUR(150))} → ${formatMoney(EUR(250))}; Pace: even → free`,
      )
    })

    it('the dialog is named by the header that holds the title', async () => {
      await h.mount(ChangeScopeDialog, {
        props: { visible: true, period: NOVEMBER, what: 'x', changes: [['Limit ', EUR(250)]] },
      })
      const dialog = document.querySelector('[role=dialog]')!
      const named = document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')
      expect(named?.textContent).toContain('Limit')
    })

    it('the title keeps "Change <what>" without changes', async () => {
      await ask()
      expect(title()).toBe("Change Food's settings")
    })

    it('an amount in the title hides under Hide amounts', async () => {
      useLayoutStore().hideAmounts = true
      await h.mount(ChangeScopeDialog, {
        props: { visible: true, period: NOVEMBER, what: 'x', changes: [['Limit ', EUR(250)]] },
      })
      expect(title()).toContain('Limit')
      expect(title()).not.toContain(formatMoney(EUR(250)))
    })

    it('the line before the buttons explains the choice picked', async () => {
      await h.mount(ChangeScopeDialog, {
        props: { visible: true, period: NOVEMBER, what: 'x', subject: 'the old limit' },
      })
      const said: Record<string, string | undefined> = {}
      for (const scope of ['from_this', 'from_next', 'this_only', 'all_history']) {
        radio(scope).click()
        await settle()
        said[scope] = consequence()
      }
      expect(said).toEqual({
        from_this: 'Past periods keep the old limit.',
        from_next: 'This period finishes under the old limit.',
        this_only: 'The next period goes back to the old limit.',
        all_history: 'Every period, past ones included, takes the change.',
      })
    })

    it('the subject defaults to the old settings', async () => {
      await ask()
      expect(consequence()).toBe('Past periods keep the old settings.')
    })

    it('a period with no end counts from today, and says days before today keep it', async () => {
      await ask({ ...NOVEMBER, start: '2026-01-01', end: null, full_days: null })
      expect(consequence()).toBe('Days before today keep the old settings.')
    })

    it('stands between the choices and the buttons', async () => {
      await ask()
      const line = document.querySelector('[data-consequence]')!
      const apply = button('Apply')
      expect(line.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(
        document.querySelector('fieldset')!.compareDocumentPosition(line) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })
  })
})
