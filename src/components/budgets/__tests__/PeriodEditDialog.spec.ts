import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { config } from '@vue/test-utils'
import Select from 'primevue/select'
import { CALENDAR_MONTH, EUR, settings } from '@/budgets/__tests__/fixtures'
import type { BudgetPeriod, PeriodDefinition } from '@/budgets/types'
import { button, choose, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import { INVALID_RING } from '@/components/refusedSave'
import { formatMoney } from '@/format/currency'
import { DERIVED_CLASS } from '@/components/derived'
import { installSelectEscape } from '@/composables/selectEscape'
import PeriodEditDialog from '../PeriodEditDialog.vue'
import RuleEditor from '../RuleEditor.vue'
import {
  allOf,
  escapeInPopover,
  setupHarness,
  tagCondition,
  teardownHarness,
  type Harness,
} from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
let stopSelectEscape: () => void
beforeEach(async () => {
  stopSelectEscape = installSelectEscape() // main.ts installs it through startAppWide()
  h = await setupHarness()
})
afterEach(async () => {
  stopSelectEscape()
  await teardownHarness(h)
})

const periodOf = (id: string): BudgetPeriod => {
  const found = h.store.periods.find((p) => p.id === id)
  if (!found) throw new Error('no period')
  return found
}
const versionsOf = (id: string) => h.store.periodVersions.filter((v) => v.period_id === id)
const edit = (period: BudgetPeriod | null) =>
  h.mount(PeriodEditDialog, { props: { visible: true, period } })
/** A number typed into a PrimeVue InputNumber, which takes it into its model on blur. */
async function typeNumber(id: string, value: string): Promise<void> {
  input(id).value = value
  input(id).dispatchEvent(new Event('input'))
  input(id).dispatchEvent(new Event('blur'))
  await settle()
}
/** The open dialogs' headers. */
const headers = () =>
  [...document.querySelectorAll('[role=dialog] .p-dialog-title')].map((e) => e.textContent?.trim())
/** Discard, by search of the whole page: a calendar's leaving popover can still be the topmost dialog. */
async function pressDiscard() {
  const found = [...document.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === 'Discard',
  )
  found!.click()
  await settle()
}
const shiftShown = () => input('period-shift').closest('.p-select')?.textContent?.trim()

describe('PeriodEditDialog', () => {
  it('creates a payday period and emits it', async () => {
    const w = await edit(null)
    await type('period-name', 'Payday month')
    await typeNumber('period-day', '25')
    await choose('period-start-on', 'The salary')
    const rule = allOf(tagCondition(h.ids.salary))
    w.findComponent(RuleEditor).vm.$emit('update:modelValue', rule)
    await settle()
    button('Save').click()
    await settle()
    const created = h.store.periods.find((p) => p.name === 'Payday month')
    expect(created).toBeDefined()
    expect(versionsOf(created!.id)).toMatchObject([
      {
        from: '2026-11-14',
        definition: {
          kind: 'months',
          day: 25,
          weekend_shift: 'previous',
          salary: { rule, days_before: 7, days_after: 7 },
        },
      },
    ])
    expect(w.emitted('saved')).toHaveLength(1)
    expect(w.emitted('saved')?.[0]).toEqual([created])
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('words the salary search as a salary, not as what a budget counts', async () => {
    await edit(null)
    await choose('period-start-on', 'The salary')
    expect(pageText()).toContain('The salary is the first transaction that matches all of:')
    expect(pageText()).not.toContain('Count transactions')
  })

  it('refuses a salary rule with no condition and stays open', async () => {
    const w = await edit(null)
    await type('period-name', 'Payday month')
    await choose('period-start-on', 'The salary')
    button('Save').click()
    await settle()
    expect(pageText()).toContain('Pick what the salary looks like')
    expect(h.store.periods.map((p) => p.name)).toEqual(['Calendar month'])
    expect(w.emitted('saved')).toBeUndefined()
  })

  it('refuses an empty block in the salary rule next to the block, and focuses its row', async () => {
    const w = await edit(null)
    await type('period-name', 'Payday month')
    await choose('period-start-on', 'The salary')
    document.querySelector<HTMLButtonElement>('[data-add-block=""]')!.click()
    await settle()
    button('Save').click()
    await settle()
    expect(document.querySelector('[data-empty-refusal]')?.textContent?.trim()).toBe(
      'This block is empty: add a condition or remove it.',
    )
    expect(document.querySelector('[data-refusal]')?.textContent?.trim()).toBe(
      'This block is empty: add a condition or remove it.',
    )
    expect(document.activeElement).toBe(document.getElementById('period-salary-empty'))
    expect(w.emitted('saved')).toBeUndefined()
  })

  it('shows its field errors red in both themes', async () => {
    await edit(null)
    await choose('period-start-on', 'The salary')
    button('Save').click()
    await settle()
    const errorOf = (words: string) =>
      [...document.querySelectorAll('small')].find((e) => e.textContent?.includes(words))
    expect(errorOf('Give the period a name.')?.className).toContain('dark:text-red-400')
    expect(errorOf('Pick what the salary looks like')?.className).toContain('dark:text-red-400')
  })

  it('the picked weekend shift resets to the derived one', async () => {
    await edit(null)
    await typeNumber('period-day', '25')
    expect(shiftShown()).toBe('Move to the previous working day')
    await typeNumber('period-day', '1')
    expect(shiftShown()).toBe('Stay on that day')
    await typeNumber('period-day', '25')
    await choose('period-shift', 'Move to the next working day')
    expect(shiftShown()).toBe('Move to the next working day')
    await typeNumber('period-day', '26')
    expect(shiftShown()).toBe('Move to the next working day')
    button('Use the derived weekend shift').click()
    await settle()
    expect(shiftShown()).toBe('Move to the previous working day')
    expect(document.querySelector('[aria-label="Use the derived weekend shift"]')).toBeNull()
  })

  it('the derived weekend shift names its source in a faint line, and its Reset shows on a phone', async () => {
    await edit(null)
    await typeNumber('period-day', '25')
    const source = document.querySelector<HTMLElement>('[data-shift-source]')
    expect(source?.textContent?.trim()).toBe(
      'Follows the day: none on the 1st, else the previous working day',
    )
    expect(source?.className).toContain(DERIVED_CLASS)
    await choose('period-shift', 'Move to the next working day')
    expect(document.querySelector('[data-shift-source]')).toBeNull()
    // Hidden until hover or focus only from the md breakpoint up: a touch screen has no hover.
    const reset = document.querySelector<HTMLElement>(
      '[aria-label="Use the derived weekend shift"]',
    )!
    expect(reset.className).toContain('md:opacity-0')
    expect(reset.className).not.toMatch(/(^|\s)opacity-0/)
    expect(reset.textContent).toContain('Use the derived shift')
  })

  it('weekend days hide while the start stays on its day', async () => {
    const weekendBoxes = () => document.querySelector('#period-weekend-6')
    await edit(null)
    await typeNumber('period-day', '25')
    expect(shiftShown()).toBe('Move to the previous working day')
    expect(weekendBoxes()).not.toBeNull()
    await choose('period-shift', 'Stay on that day')
    expect(weekendBoxes()).toBeNull()
    expect(pageText()).not.toContain('Weekend days')
    await choose('period-shift', 'Move to the next working day')
    expect(weekendBoxes()).not.toBeNull()
    // Derived "none" (the 1st) hides them too.
    button('Use the derived weekend shift').click()
    await settle()
    await typeNumber('period-day', '1')
    expect(shiftShown()).toBe('Stay on that day')
    expect(weekendBoxes()).toBeNull()
  })

  it("the period's Archive button has the inbox icon", async () => {
    await edit(periodOf(h.ids.month))
    const archive = button('Archive')
    expect(archive.querySelector('.pi-inbox')).not.toBeNull()
  })

  it('says how many budgets use the period', async () => {
    await edit(periodOf(h.ids.month))
    expect(pageText()).toContain('Used by 3 budgets: Food, Eating out, Work money')
  })

  it('renaming asks nothing', async () => {
    const w = await edit(periodOf(h.ids.month))
    await type('period-name', 'Month')
    button('Save').click()
    await settle()
    expect(document.getElementById('change-scope-from_this')).toBeNull()
    expect(periodOf(h.ids.month).name).toBe('Month')
    expect(versionsOf(h.ids.month)).toHaveLength(1)
    expect(w.emitted('saved')).toHaveLength(1)
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('a changed definition asks the scope and changes from the next period', async () => {
    const w = await edit(periodOf(h.ids.month))
    await typeNumber('period-day', '25')
    button('Save').click()
    await settle()
    expect(pageText()).toContain('Change Calendar month')
    expect(versionsOf(h.ids.month)).toHaveLength(1)
    input('change-scope-from_next').click()
    await settle()
    button('Apply').click()
    await settle()
    const versions = versionsOf(h.ids.month)
    expect(versions.map((v) => v.from)).toEqual(['2020-01-01', '2026-12-01'])
    expect(versions[0]?.definition).toMatchObject({ day: 1 })
    expect(versions[1]?.definition).toMatchObject({
      kind: 'months',
      day: 25,
      weekend_shift: 'previous',
    })
    expect(w.emitted('saved')).toHaveLength(1)
    expect(w.emitted('update:visible')?.slice(-1)[0]).toEqual([false])
  })

  // A1's table, row 10 (BUDGET-05.9): the date shown is in October, a closed month; Food counted
  // a 10.00 € expense on 20 Oct. A month starting on the 10th from this period on (from 1 Oct)
  // moves October's start: 1–9 Oct no longer counts it.
  it('BUDGET-05.9 a definition change from this period on that moves a closed period lists it and needs rewrite history (row 10)', async () => {
    await h.expense(10, h.ids.food, '2026-10-20')
    h.store.shownDate = '2026-10-15'
    await settle()
    const w = await edit(periodOf(h.ids.month))
    await typeNumber('period-day', '10')
    button('Save').click()
    await settle()
    const listed = () =>
      [...document.querySelectorAll('[aria-label="Budgets whose past changes"] [data-budget]')].map(
        (li) => li.textContent!.replace(/\s+/g, ' '),
      )
    // Food counts less; Eating out and Work money count the same, but 1–9 Oct's prorated limit
    // leaves less over (their result: row 12).
    expect(listed()).toEqual([
      expect.stringContaining(`${formatMoney(EUR(10))} → ${formatMoney(EUR(0))}`),
      expect.stringContaining('left'),
      expect.stringContaining('left'),
    ])
    expect(listed()[0]).toContain('Food')
    expect(listed().slice(1).join()).toContain('Eating out')
    button('Apply').click()
    await settle()
    expect(versionsOf(h.ids.month)).toHaveLength(1) // asked first
    await type('rewrite-history', 'rewrite history')
    button('Rewrite history').click()
    await settle()
    expect(versionsOf(h.ids.month).map((v) => v.from)).toEqual(['2020-01-01', '2026-10-01'])
    expect(w.emitted('saved')).toHaveLength(1)
  })

  it.each(['Rewrite history', 'rewrite history ', 'rewrite histor'])(
    'BUDGET-05.9 a definition change that moves a closed period accepts only "rewrite history" exactly, not %j; Back and Cancel write nothing (row 10)',
    async (near) => {
      await h.expense(10, h.ids.food, '2026-10-20')
      h.store.shownDate = '2026-10-15'
      await settle()
      const w = await edit(periodOf(h.ids.month))
      await typeNumber('period-day', '10')
      button('Save').click()
      await settle()
      button('Apply').click()
      await settle()
      await type('rewrite-history', near)
      expect(button('Rewrite history').disabled).toBe(true)
      button('Rewrite history').click()
      await settle()
      expect(versionsOf(h.ids.month)).toHaveLength(1)
      expect(w.emitted('saved')).toBeUndefined()
      button('Back').click()
      await settle()
      button('Cancel').click()
      await settle()
      expect(versionsOf(h.ids.month)).toHaveLength(1)
      expect(w.emitted('saved')).toBeUndefined()
    },
  )

  it('BUDGET-05.9 the same change from the next period on lists nothing and saves with no typed step (row 6)', async () => {
    await h.expense(10, h.ids.food, '2026-10-20')
    h.store.shownDate = '2026-10-15'
    await settle()
    const w = await edit(periodOf(h.ids.month))
    await typeNumber('period-day', '10')
    button('Save').click()
    await settle()
    expect(document.querySelector('[aria-label="Budgets whose past changes"]')).not.toBeNull()
    input('change-scope-from_next').click()
    await settle()
    expect(document.querySelector('[aria-label="Budgets whose past changes"]')).toBeNull()
    button('Apply').click()
    await settle()
    expect(document.getElementById('rewrite-history')).toBeNull()
    expect(versionsOf(h.ids.month).map((v) => v.from)).not.toContain('2026-10-01')
    expect(versionsOf(h.ids.month)).toHaveLength(2)
    expect(w.emitted('saved')).toHaveLength(1)
  })

  it("counts from the named period's start, not a budget's", async () => {
    h.tick()
    const spare = await h.repos.periods.create('Own month', '2020-01-01', CALENDAR_MONTH)
    h.tick()
    await h.repos.budgets.create(
      { name: 'Late', colour: null, icon: null },
      '2026-11-14',
      settings({ rule: allOf(tagCondition(h.ids.food)), limit: EUR(10), period_id: spare.id }),
    )
    await h.store.load()
    await edit(periodOf(spare.id))
    await typeNumber('period-day', '25')
    button('Save').click()
    await settle()
    expect(pageText()).toContain('From this period on (from 1 Nov)')
    expect(pageText()).not.toContain('from 14 Nov')
  })

  it('shows the refusal for a period in use and stays open', async () => {
    const w = await edit(periodOf(h.ids.month))
    button('Archive').click()
    await settle()
    expect(pageText()).toContain('It is used by Food, Eating out, Work money.')
    expect(periodOf(h.ids.month).archived_at_utc).toBeNull()
    expect(w.emitted('update:visible')).toBeUndefined()
  })

  it('archives an unused period', async () => {
    h.tick()
    const spare = await h.repos.periods.create('Spare', '2020-01-01', CALENDAR_MONTH)
    await h.store.load()
    const w = await edit(periodOf(spare.id))
    expect(pageText()).toContain('Not used by any budget.')
    button('Archive').click()
    await settle()
    expect(periodOf(spare.id).archived_at_utc).not.toBeNull()
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('brings an archived period back', async () => {
    h.tick()
    const spare = await h.repos.periods.create('Spare', '2020-01-01', CALENDAR_MONTH)
    await h.store.archivePeriod(spare.id, true)
    await edit(periodOf(spare.id))
    expect(() => button('Archive')).toThrow()
    button('Unarchive').click()
    await settle()
    expect(periodOf(spare.id).archived_at_utc).toBeNull()
  })
  describe('with real transitions (a Dialog listens for Escape once it has entered)', () => {
    const stubs = config.global.stubs
    beforeEach(() => {
      config.global.stubs = { ...stubs, transition: false }
    })
    afterEach(() => {
      config.global.stubs = stubs
    })
    const escape = async () => {
      // Every open dialog and overlay hears Escape on the document.
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }))
      await settle()
    }

    it('APP-08.5 Escape on a closed Select closes the period dialog', async () => {
      const w = await edit(null)
      const kind = input('period-kind')
      expect(kind.getAttribute('aria-expanded')).toBe('false')
      kind.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }),
      )
      await settle()
      // Nothing was changed, so it closes at once.
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it("Escape in the salary search's picker closes the picker, not the period dialog", async () => {
      const w = await edit(null)
      await type('period-name', 'Payday month')
      await choose('period-start-on', 'The salary')
      document.querySelector<HTMLButtonElement>('[data-add-condition=""]')!.click()
      await settle()
      expect(headers()).toEqual(['New period', 'Add a condition'])
      await escape()
      expect(w.emitted('update:visible')).toBeUndefined()
      expect(input('period-name').value).toBe('Payday month')
      await escape()
      // A changed form asks before it closes.
      expect(pageText()).toContain('Discard your changes?')
      await pressDiscard()
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it("Escape from inside a day's calendar, as a browser sends it, leaves the dialog open", async () => {
      const w = await edit(null)
      await choose('period-kind', 'A date range')
      const pick = button('Pick the last day')
      pick.click()
      await settle()
      await escapeInPopover()
      await settle()
      expect(pick.getAttribute('aria-expanded')).toBe('false')
      expect(w.emitted('update:visible')).toBeUndefined()
      await escape()
      // A changed form asks before it closes.
      expect(pageText()).toContain('Discard your changes?')
      await pressDiscard()
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('a calendar open when the kind changes does not keep Escape from the dialog', async () => {
      const w = await edit(null)
      await choose('period-kind', 'A date range')
      button('Pick the last day').click()
      await settle()
      // From the keyboard: the calendar stays open while the kind changes under it.
      w.findAllComponents(Select)
        .find((c) => c.props('inputId') === 'period-kind')!
        .vm.$emit('update:modelValue', 'days')
      await settle()
      expect(document.getElementById('period-range-end')).toBeNull()
      await escape()
      // A changed form asks before it closes.
      expect(pageText()).toContain('Discard your changes?')
      await pressDiscard()
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it("Escape in a day's calendar closes the calendar, not the period dialog", async () => {
      const w = await edit(null)
      await choose('period-kind', 'Every N days')
      const pick = button('Pick the day it is counted from')
      pick.click()
      await settle()
      expect(pick.getAttribute('aria-expanded')).toBe('true')
      await escape()
      expect(w.emitted('update:visible')).toBeUndefined()
      expect(pick.getAttribute('aria-expanded')).toBe('false')
      await escape()
      // A changed form asks before it closes.
      expect(pageText()).toContain('Discard your changes?')
      await pressDiscard()
      expect(w.emitted('update:visible')).toEqual([[false]])
    })
  })

  it('a salary month with no salary rule shows the rule', async () => {
    const scrollIntoView = vi.fn()
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    try {
      await edit(null)
      await type('period-name', 'Payday month')
      await choose('period-start-on', 'The salary')
      button('Save').click()
      await settle()
      const box = document.getElementById('period-salary-rule')!
      expect(box.className).toContain(INVALID_RING)
      expect(scrollIntoView.mock.contexts[scrollIntoView.mock.contexts.length - 1]).toBe(box)
      expect(box.contains(document.activeElement)).toBe(true)
      expect(document.activeElement).not.toBe(box)
      expect(document.querySelector('[data-refusal]')?.textContent?.trim()).toBe(
        'Pick what the salary looks like: a category, a merchant or an account.',
      )
      expect(document.querySelector('[data-refusal]')!.closest('.p-dialog-footer')).not.toBeNull()
      expect(h.store.periods.find((p) => p.name === 'Payday month')).toBeUndefined()
    } finally {
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })
  it('its footer wraps, so the refusal is not squeezed beside the buttons on a phone', async () => {
    await edit(periodOf(h.ids.month))
    expect(button('Save').parentElement!.className).toContain('flex-wrap')
  })

  it("Cancel on a changed form asks 'Discard your changes?'", async () => {
    const w = await edit(null)
    expect(pageText()).not.toContain('Discard your changes?')
    await type('period-name', 'Payday month')
    button('Cancel').click()
    await settle()
    expect(pageText()).toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toBeUndefined()
    button('Keep editing').click()
    await settle()
    expect(pageText()).not.toContain('Discard your changes?')
    button('Cancel').click()
    await settle()
    button('Discard').click()
    await settle()
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('Cancel on an unchanged form closes at once', async () => {
    const w = await edit(null)
    button('Cancel').click()
    await settle()
    expect(pageText()).not.toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it.each([
    ['the 1st, no shift', 1],
    ['the 25th, shifted to the previous working day', 25],
  ])(
    'an existing period (%s) with a derived weekend shift closes on Escape at once',
    async (_, day) => {
      h.tick()
      const p = await h.repos.periods.create('Derived', '2020-01-01', {
        ...(CALENDAR_MONTH as Extract<PeriodDefinition, { kind: 'months' }>),
        day,
        weekend_shift: day === 1 ? 'none' : 'previous',
      })
      await h.store.load()
      const stubs = config.global.stubs
      config.global.stubs = { ...stubs, transition: false }
      try {
        const w = await edit(periodOf(p.id))
        await settle()
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }))
        await settle()
        expect(pageText()).not.toContain('Discard your changes?')
        expect(w.emitted('update:visible')).toEqual([[false]])
      } finally {
        config.global.stubs = stubs
      }
    },
  )

  describe('Escape and the close button on a form with changes (real transitions)', () => {
    const stubs = config.global.stubs
    beforeEach(() => {
      config.global.stubs = { ...stubs, transition: false }
    })
    afterEach(() => {
      config.global.stubs = stubs
    })
    const escape = async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }))
      await settle()
    }
    const asked = () => pageText().includes('Discard your changes?')

    it('Escape on a changed form asks, and Keep editing leaves what was typed', async () => {
      const w = await edit(null)
      await type('period-name', 'Payday month')
      await escape()
      expect(asked()).toBe(true)
      expect(w.emitted('update:visible')).toBeUndefined()
      button('Keep editing').click()
      await settle()
      expect(asked()).toBe(false)
      expect(input('period-name').value).toBe('Payday month')
    })

    it('the close button on a changed form asks too', async () => {
      const w = await edit(null)
      await type('period-name', 'Payday month')
      button('Close').click()
      await settle()
      expect(asked()).toBe(true)
      expect(w.emitted('update:visible')).toBeUndefined()
      button('Discard').click()
      await settle()
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('the close button and Escape on an unchanged form close at once', async () => {
      const w = await edit(null)
      await escape()
      expect(asked()).toBe(false)
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('Keep editing after Cancel returns the focus to the first field', async () => {
      await edit(null)
      // The dialog moves the focus into itself once its enter transition ends, a frame or two after
      // mounting (later under load); wait for that, or it lands after the restore under test.
      await vi.waitFor(() =>
        expect(document.activeElement?.closest('[role=dialog]')).not.toBeNull(),
      )
      await type('period-name', 'Payday month')
      // A real click focuses the button it presses.
      button('Cancel').focus()
      button('Cancel').click()
      await settle()
      button('Keep editing').click()
      await settle()
      expect(document.activeElement).toBe(input('period-name'))
    })
  })
})
