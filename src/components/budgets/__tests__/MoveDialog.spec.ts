import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { config } from '@vue/test-utils'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { formatMoney } from '@/format/currency'
import { useLayoutStore } from '@/stores/layout'
import { EUR, settings } from '@/budgets/__tests__/fixtures'
import { button, input, optionsOf, pageText, settle, type } from '@/components/tags/__tests__/dom'
import MoveDialog from '../MoveDialog.vue'
import { STICKY_FOOTER } from '@/components/refusedSave'
import { held } from './dbInitMock'
import { allOf, setupHarness, tagCondition, teardownHarness, type Harness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness

/** Picks the option whose label is `label`; a budget's option goes on with how it stands, so it only has to start so. */
async function choose(id: string, label: string): Promise<void> {
  const option = (await optionsOf(id)).find((o) => o.textContent?.trim().startsWith(label))
  if (!option) throw new Error(`no option "${label}"`)
  option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  await settle()
}
let travel: ShortId
let trip: ShortId
beforeEach(async () => {
  h = await setupHarness()
  // Travel: 300 EUR a month; Trip: 100 000 KZT a month.
  h.tick()
  const category = (await held.tags!.create({ kind: 'category', name: 'Travel' })).id
  h.tick()
  const over = { rule: allOf(tagCondition(category)), period_id: h.ids.month }
  travel = (
    await h.store.createBudget(
      { name: 'Travel', colour: null, icon: null },
      settings({ ...over, limit: moneyAmount(30000, 2, 'EUR') }),
      '2026-10-01',
    )
  ).id
  h.tick()
  trip = (
    await h.store.createBudget(
      { name: 'Trip', colour: null, icon: null },
      settings({ ...over, currency: 'KZT', limit: moneyAmount(10000000, 2, 'KZT') }),
      '2026-10-01',
    )
  ).id
})
afterEach(() => teardownHarness(h))

const moves = () => h.repos.moves.list()

function open(props: { move?: Awaited<ReturnType<typeof moves>>[number] | null } = {}) {
  return h.mount(MoveDialog, {
    props: {
      visible: true,
      move: props.move ?? null,
      budgetId: h.ids.foodBudget,
      day: '2026-11-14',
    },
  })
}

describe('MoveDialog', () => {
  const note = () => document.querySelector<HTMLElement>('[data-move-warning]')

  /** The amount the From line shows ("Food: 270,00 € left"), as a number. */
  const fromLineAmount = () => {
    const text = document.querySelector('[data-side="from"] [data-side-state]')?.textContent ?? ''
    const m = /(\d[\d.,\s\u00a0\u202f]*[.,]\d{2})/.exec(text)
    return Number(m![1]!.replace(/[^\d.,]/g, '').replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.'))
  }

  it('PILE-07.4 the note names what the From line says is left, not the allotment, and Save stays enabled', async () => {
    await open()
    // Food: 700.00 a month, 430.00 spent: the From line says 270.00 left.
    expect(document.querySelector('[data-side="from"] [data-side-state]')?.textContent).toMatch(/Food: 270[.,]00.* left/)
    expect(fromLineAmount()).toBe(270)
    await type('move-amount', '500')
    await choose('move-to', 'Travel')
    expect(note()?.textContent?.replace(/\s+/g, ' ')).toContain(
      `More than this period has available: ${formatMoney(EUR(270))}. You can still save.`,
    )
    expect(button('Save').disabled).toBe(false)
    // Within what the gauge shows as available (the allotment, 700, is not it): no note.
    await type('move-amount', '200')
    expect(note()).toBeNull()
    await type('move-amount', '270')
    expect(note()).toBeNull()
    await type('move-amount', '271')
    expect(note()).not.toBeNull()
    // Above it, Save still writes the move.
    await type('move-amount', '500')
    button('Save').click()
    await settle()
    expect(await moves()).toHaveLength(1)
  })

  it('PILE-08.9 the amount field points at the note by aria-describedby, and at no id that is not there', async () => {
    await open()
    const field = () => document.getElementById('move-amount')!
    expect(field().getAttribute('aria-describedby')).toBeNull()
    await type('move-amount', '500')
    await choose('move-to', 'Travel')
    const id = field().getAttribute('aria-describedby')
    expect(id).toBe('move-amount-warning')
    expect(document.getElementById(id!)).toBe(note())
  })

  it("PILE-07.4 the note's amount hides with Hide amounts", async () => {
    useLayoutStore().hideAmounts = true
    await open()
    await type('move-amount', '500')
    await settle()
    expect(note()?.textContent).toContain('More than this period has available')
    expect(note()?.textContent).not.toContain(formatMoney(EUR(270)))
    useLayoutStore().hideAmounts = false
  })

  it('PILE-07.4 an edited move has its own saved amount added back, so no note up to what the period then shows as left', async () => {
    h.tick()
    const [made] = await h.store.createMoves([
      {
        made_on: '2026-11-14',
        from_budget_id: h.ids.foodBudget,
        from_date: '2026-11-10',
        to_budget_id: travel,
        to_date: '2026-12-01',
        amount: moneyAmount(5000, 2, 'EUR'),
        note: '',
        spread_of: null,
      },
    ])
    await settle()
    await open({ move: made })
    // The gauge counts the 50.00 as given: 220.00 left; with the move's own amount back, 270.00.
    expect(fromLineAmount()).toBe(220)
    await type('move-amount', '270')
    expect(note()).toBeNull()
    await type('move-amount', '271')
    expect(note()?.textContent?.replace(/\s+/g, ' ')).toContain(formatMoney(EUR(270)))
    expect(button('Save').disabled).toBe(false)
  })

  it('PILE-07.4 an overspent giving period holds nothing, whatever its allotment', async () => {
    // Over by 241.96: the allotment is still 700.00, the gauge shows no room.
    await h.expense(511.96, h.ids.food, '2026-11-10')
    await open()
    await choose('move-from', 'Food')
    await type('move-amount', '1')
    await choose('move-to', 'Travel')
    expect(note()?.textContent?.replace(/\s+/g, ' ')).toContain(
      `More than this period has available: ${formatMoney(EUR(0))}.`,
    )
  })

  it('PILE-07.4 an at-least budget gives no note: its gauge shows no available figure', async () => {
    h.tick()
    const goal = (
      await h.store.createBudget(
        { name: 'Food goal', colour: null, icon: null },
        settings({
          limit_kind: 'at_least',
          limit: EUR(700),
          rule: allOf(tagCondition(h.ids.food)),
          period_id: h.ids.month,
        }),
        '2026-10-01',
      )
    ).id
    await h.mount(MoveDialog, {
      props: { visible: true, move: null, budgetId: goal, day: '2026-11-14' },
    })
    await type('move-amount', '99999')
    await choose('move-to', 'Travel')
    expect(note()).toBeNull()
  })

  it('PILE-07.4 no note while Outside gives, however large the amount', async () => {
    await open()
    await type('move-amount', '99999')
    expect(note()).not.toBeNull()
    await choose('move-from', 'Outside')
    expect(note()).toBeNull()
  })

  it("moves 50 € from Food's November to Travel's December", async () => {
    const w = await open()
    expect(pageText()).toContain('Move money')
    // The To side starts unchosen.
    expect(pageText()).toContain('Choose a budget')
    await type('move-amount', '50')
    await choose('move-to', 'Travel')
    await choose('move-to-period', '1 Dec – 31 Dec')
    button('Save').click()
    await settle()
    const [move, ...rest] = await moves()
    expect(rest).toEqual([])
    expect(move).toMatchObject({
      from_budget_id: h.ids.foodBudget,
      to_budget_id: travel,
      // Both periods named by their middle day (final review L1).
      from_date: '2026-11-16',
      to_date: '2026-12-16',
      spread_of: null,
      note: null,
    })
    expect(move!.amount).toEqual({ value: 5000, scale: 2, currency: 'EUR' })
    expect(w.emitted('saved')).toEqual([[]])
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it("shows the store's refusal as the app's other dialogs do, and stays open", async () => {
    const w = await open()
    vi.spyOn(h.store, 'createMoves').mockRejectedValueOnce(new Error('Refused for a test.'))
    await type('move-amount', '50')
    await choose('move-to', 'Travel')
    button('Save').click()
    await settle()
    expect(document.querySelector('.p-message-error')?.textContent).toContain('Refused for a test.')
    expect(w.emitted('update:visible')).toBeUndefined()
  })

  it('opens with the cursor in the amount', async () => {
    // With real transitions: a Dialog moves the focus in once it has entered.
    const stubs = config.global.stubs
    config.global.stubs = { ...stubs, transition: false }
    try {
      await open()
      expect(document.activeElement).toBe(input('move-amount'))
    } finally {
      config.global.stubs = stubs
    }
  })

  it('does not save while the To side is not chosen', async () => {
    const w = await open()
    await type('move-amount', '50')
    button('Save').click()
    await settle()
    expect(pageText()).toContain('Choose where the money goes.')
    // Red in both themes, as the budget form's errors.
    expect(
      [...document.querySelectorAll('small')].find((e) =>
        e.textContent?.includes('Choose where the money goes.'),
      )?.className,
    ).toContain('dark:text-red-400')
    expect(await moves()).toEqual([])
    expect(w.emitted('saved')).toBeUndefined()
  })

  it('a top-up from Outside is in the receiving currency', async () => {
    await open()
    await choose('move-from', 'Outside')
    await choose('move-to', 'Trip')
    await type('move-amount', '5000')
    button('Save').click()
    await settle()
    const [move] = await moves()
    expect(move).toMatchObject({ from_budget_id: null, from_date: null, to_budget_id: trip })
    expect(move!.amount).toEqual({ value: 500000, scale: 2, currency: 'KZT' })
  })

  it('swaps the sides', async () => {
    await open()
    await choose('move-to', 'Travel')
    await type('move-amount', '10')
    button('Swap').click()
    await settle()
    button('Save').click()
    await settle()
    const [move] = await moves()
    expect(move).toMatchObject({ from_budget_id: travel, to_budget_id: h.ids.foodBudget })
    expect(move!.amount.currency).toBe('EUR')
  })

  it('edits a move', async () => {
    h.tick()
    const [made] = await h.store.createMoves([
      {
        made_on: '2026-11-14',
        from_budget_id: h.ids.foodBudget,
        from_date: '2026-11-10',
        to_budget_id: travel,
        to_date: '2026-12-01',
        amount: moneyAmount(5000, 2, 'EUR'),
        note: 'for the trip',
        spread_of: null,
      },
    ])
    await settle()
    const w = await open({ move: made })
    expect(pageText()).toContain('Edit move')
    expect(input('move-amount').value).toBe('50.00')
    expect(input('move-note').value).toBe('for the trip')
    await type('move-amount', '70')
    button('Save').click()
    await settle()
    const [move, ...rest] = await moves()
    expect(rest).toEqual([])
    expect(move).toMatchObject({
      id: made!.id,
      from_date: '2026-11-10',
      made_on: '2026-11-14',
      note: 'for the trip',
    })
    expect(move!.amount).toEqual({ value: 7000, scale: 2, currency: 'EUR' })
    expect(w.emitted('saved')).toEqual([[]])
  })

  describe('an overspent budget', () => {
    /** Food is 700 for November and the harness has 430 spent on it: 511.96 more leaves it over by 241.96. */
    const overspendFood = () => h.expense(511.96, h.ids.food, '2026-11-10')
    const sideState = (which: 'from' | 'to') =>
      document.querySelector(`[data-side="${which}"] [data-side-state]`)?.textContent?.trim()
    const selectShows = (id: string) =>
      input(id).closest('.p-select')?.querySelector('.p-select-label')?.textContent?.trim()

    it("a move from an overspent budget's page goes into it", async () => {
      await overspendFood()
      await open()
      expect(selectShows('move-to')).toBe('Food')
      expect(selectShows('move-from')).toBe('Choose a budget')
      // Swap stays: the money can still be taken out of it.
      button('Swap').click()
      await settle()
      expect(selectShows('move-from')).toBe('Food')
      expect(selectShows('move-to')).toBe('Choose a budget')
    })

    it('a budget that is not overspent still gives, and To starts empty', async () => {
      await open()
      expect(selectShows('move-from')).toBe('Food')
      expect(selectShows('move-to')).toBe('Choose a budget')
    })

    // Only a spending cap overspends: the verdict is read by the budget's words (`wordsReading`).
    // Read as a spending cap, each of these (its ledger result below 0) would be overspent and go
    // on the To side.
    describe('a budget of other words', () => {
      const openOn = (budgetId: ShortId) =>
        h.mount(MoveDialog, {
          props: { visible: true, move: null, budgetId, day: '2026-11-14' },
        })
      const made = async (name: string, over: Parameters<typeof settings>[0]) => {
        h.tick()
        return (
          await h.store.createBudget(
            { name, colour: null, icon: null },
            settings(over),
            '2026-10-01',
          )
        ).id
      }

      it('an income budget over its cap still gives, and To starts empty', async () => {
        const pay = await made('Pay', {
          flow: 'income',
          limit_kind: 'at_most',
          limit: EUR(1000),
          rule: allOf(tagCondition(h.ids.salary)),
          period_id: h.ids.month,
        })
        await h.expense(1200, h.ids.salary, '2026-11-03', {
          account_id__from: null,
          account_id__to: h.ids.wallet,
        })
        await openOn(pay)
        expect(sideState('from')).toMatch(/^Pay: over the cap by 200[.,]00/)
        expect(selectShows('move-from')).toBe('Pay')
        expect(selectShows('move-to')).toBe('Choose a budget')
      })

      it('a spending budget short of its target still gives, and To starts empty', async () => {
        // At least 700 on Food: the harness's 430 leaves 270 to spend.
        const goal = await made('Food goal', {
          limit_kind: 'at_least',
          limit: EUR(700),
          rule: allOf(tagCondition(h.ids.food)),
          period_id: h.ids.month,
        })
        await openOn(goal)
        expect(sideState('from')).toMatch(/^Food goal: 270[.,]00.* to spend$/)
        expect(selectShows('move-from')).toBe('Food goal')
        expect(selectShows('move-to')).toBe('Choose a budget')
      })
    })

    it('each side says how its budget stands', async () => {
      await overspendFood()
      await open()
      await choose('move-from', 'Travel')
      expect(sideState('to')).toMatch(/^Food: over by 241[.,]96/)
      expect(sideState('from')).toMatch(/^Travel: 300[.,]00.* left$/)
      // A period neither shown nor in the history: no state line.
      await choose('move-to-period', '1 Dec – 31 Dec')
      expect(sideState('to')).toBeUndefined()
      // An earlier, closed one is in the history.
      await choose('move-to-period', '1 Oct – 31 Oct')
      expect(sideState('to')).toMatch(/^Food: /)
    })

    it('the list shows what each budget holds', async () => {
      await overspendFood()
      await open()
      const options = await optionsOf('move-from')
      const food = options.find((o) => o.textContent?.includes('Food'))
      const travelOption = options.find((o) => o.textContent?.includes('Travel'))
      expect(food?.textContent).toMatch(/over by 241[.,]96/)
      expect(travelOption?.textContent).toMatch(/300[.,]00.* left/)
    })
  })

  describe('an envelope with no period', () => {
    /** Holiday fund: an envelope with no period from 1 Oct, so one open-ended period. */
    async function holidayFund(): Promise<ShortId> {
      h.tick()
      return (
        await h.store.createBudget(
          { name: 'Holiday fund', colour: null, icon: null },
          settings({ flow: 'nothing', limit: null, period_id: null, pace: 'off' }),
          '2026-10-01',
        )
      ).id
    }
    const heldOn = async (fund: ShortId, day: string) => {
      h.store.shownDate = day
      await settle()
      return h.store.view(fund)!.shown!.ledger.moves_in
    }

    it('is named by the day the move is made, never by its first day', async () => {
      const fund = await holidayFund()
      await open()
      await type('move-amount', '50')
      await choose('move-to', 'Holiday fund')
      // Its one period, picked by hand: the option is the day the move is made.
      await choose('move-to-period', 'from 1 Oct')
      button('Save').click()
      await settle()
      const [move] = await moves()
      expect(move).toMatchObject({
        made_on: '2026-11-14',
        to_budget_id: fund,
        to_date: '2026-11-14',
      })
      // A move made today is not in the fund before today.
      expect(await heldOn(fund, '2026-11-13')).toBe(0)
      expect(await heldOn(fund, '2026-11-14')).toBe(50)
    })

    it('opened at another date, still names it by the day the move is made', async () => {
      const fund = await holidayFund()
      await h.mount(MoveDialog, {
        props: { visible: true, move: null, budgetId: fund, day: '2026-10-15' },
      })
      await type('move-amount', '20')
      await choose('move-to', 'Outside')
      button('Save').click()
      await settle()
      const [move] = await moves()
      expect(move).toMatchObject({ from_budget_id: fund, from_date: '2026-11-14' })
    })

    it('an edited move keeps the day it was made', async () => {
      const fund = await holidayFund()
      h.tick()
      const [made] = await h.store.createMoves([
        {
          made_on: '2026-11-03',
          from_budget_id: null,
          from_date: null,
          to_budget_id: fund,
          to_date: '2026-10-01', // as the picker used to write it: the period's first day
          amount: moneyAmount(5000, 2, 'EUR'),
          note: null,
          spread_of: null,
        },
      ])
      await settle()
      await open({ move: made })
      await type('move-amount', '60')
      button('Save').click()
      await settle()
      expect((await moves())[0]).toMatchObject({ made_on: '2026-11-03', to_date: '2026-11-03' })
    })
  })

  it('refuses the same period named by two different days', async () => {
    h.tick()
    const [made] = await h.store.createMoves([
      {
        made_on: '2026-11-14',
        from_budget_id: h.ids.foodBudget,
        from_date: '2026-11-10',
        to_budget_id: h.ids.foodBudget,
        to_date: '2026-11-01',
        amount: moneyAmount(5000, 2, 'EUR'),
        note: null,
        spread_of: null,
      },
    ])
    await settle()
    await open({ move: made })
    await type('move-amount', '60')
    button('Save').click()
    await settle()
    expect(pageText()).toContain('That is the same period of the same budget.')
    expect((await moves())[0]!.amount.value).toBe(5000)
  })

  it('Remove emits removed and the move is gone', async () => {
    h.tick()
    const [made] = await h.store.createMoves([
      {
        made_on: '2026-11-14',
        from_budget_id: null,
        from_date: null,
        to_budget_id: travel,
        to_date: '2026-11-01',
        amount: moneyAmount(2500, 2, 'EUR'),
        note: null,
        spread_of: null,
      },
    ])
    await settle()
    const w = await open({ move: made })
    button('Remove').click()
    await settle()
    expect(w.emitted('removed')).toEqual([[made!.id]])
    expect(await moves()).toEqual([])
  })

  it('a refused Save shows the amount: focused, marked, and said by the footer', async () => {
    const w = await open()
    input('move-note').focus()
    button('Save').click()
    await settle()
    expect(document.activeElement).toBe(input('move-amount'))
    expect(input('move-amount').getAttribute('aria-invalid')).toBe('true')
    expect(document.querySelector('[data-refusal]')?.textContent?.trim()).toBe('Type an amount.')
    expect(
      document.querySelector('[data-refusal]')!.closest('[data-form-footer]')?.className,
    ).toContain(STICKY_FOOTER)
    expect(await moves()).toEqual([])
    expect(w.emitted('saved')).toBeUndefined()
  })

  it("Cancel on a changed form asks 'Discard your changes?'", async () => {
    const w = await open()
    expect(pageText()).not.toContain('Discard your changes?')
    await type('move-amount', '50')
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
    const w = await open()
    button('Cancel').click()
    await settle()
    expect(pageText()).not.toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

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
      const w = await open()
      await type('move-amount', '50')
      await escape()
      expect(asked()).toBe(true)
      expect(w.emitted('update:visible')).toBeUndefined()
      button('Keep editing').click()
      await settle()
      expect(asked()).toBe(false)
      expect(input('move-amount').value).toBe('50')
    })

    it('the close button on a changed form asks too', async () => {
      const w = await open()
      await type('move-amount', '50')
      button('Close').click()
      await settle()
      expect(asked()).toBe(true)
      expect(w.emitted('update:visible')).toBeUndefined()
      button('Discard').click()
      await settle()
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('the close button and Escape on an unchanged form close at once', async () => {
      const w = await open()
      await escape()
      expect(asked()).toBe(false)
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('Keep editing after Cancel returns the focus to the first field', async () => {
      await open()
      await type('move-amount', '50')
      // A real click focuses the button it presses.
      button('Cancel').focus()
      button('Cancel').click()
      await settle()
      button('Keep editing').click()
      await settle()
      expect(document.activeElement).toBe(input('move-amount'))
    })
  })
})
