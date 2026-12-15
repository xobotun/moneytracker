import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { CountedRow } from '@/budgets/engine'
import { settings } from '@/budgets/__tests__/fixtures'
import { button, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import { STICKY_FOOTER } from '@/components/refusedSave'
import { formatApprox, formatMoney } from '@/format/currency'
import { useLayoutStore } from '@/stores/layout'
import { useTransactionsStore } from '@/stores/transactions'
import SpreadDialog from '../SpreadDialog.vue'
import { held } from './dbInitMock'
import { allOf, setupHarness, tagCondition, teardownHarness, type Harness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
let furniture: ShortId
let category: ShortId
beforeEach(async () => {
  h = await setupHarness()
  h.tick()
  category = (await held.tags!.create({ kind: 'category', name: 'Furniture' })).id
  h.tick()
  furniture = (
    await h.store.createBudget(
      { name: 'Furniture', colour: null, icon: null },
      settings({
        rule: allOf(tagCondition(category)),
        period_id: h.ids.month,
        limit: moneyAmount(20000, 2, 'EUR'),
      }),
      '2026-10-01',
    )
  ).id
})
afterEach(() => teardownHarness(h))

/** The row of the transaction in Furniture's shown period. */
function rowOf(id: string, budget = furniture): CountedRow {
  return h.store.view(budget)!.rows.find((r) => r.transaction_id === id)!
}

async function sofa() {
  const t = await h.expense(500, category, '2026-11-10', { description__user: 'sofa' })
  return { t, row: rowOf(t.id) }
}

async function sofaDialog() {
  const { row } = await sofa()
  return h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
}

async function typeAll(values: string[]) {
  for (const [i, v] of values.entries()) await type(`spread-${i}`, v)
}

describe('SpreadDialog', () => {
  /** A sofa of 500 spread as 200 + 150 + 150, then its amount raised to 600; the row as it is now. */
  async function spreadThenRaised() {
    const { t, row } = await sofa()
    await h.store.spread(furniture, t, [200, 150, 150])
    const amount = moneyAmount(60000, 2, 'EUR')
    await useTransactionsStore().update(t.id, {
      amount__from: amount,
      amount__to: amount,
      categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
    })
    await vi.waitFor(() => expect(rowOf(t.id).converted).toBe(600))
    expect(row.transaction_id).toBe(t.id)
    return { t, row: rowOf(t.id) }
  }

  it('PILE-08.9 a spread purchase opens as Redo the spread, prefilled for its current amount', async () => {
    const { row } = await spreadThenRaised()
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    expect(document.querySelector('.p-dialog-title')!.textContent).toBe('Redo the spread')
    // The room the old spread made (300) is not the budget's own: this period's share is the limit.
    expect([0, 1, 2].map((i) => input(`spread-${i}`).value)).toEqual(['200.00', '200.00', '200.00'])
  })

  it("PILE-08.11 a purchase moved into another period: the redo's offer counts only the old moves that touch the shown period", async () => {
    // Counting all of them (300) as borrowed here gave [0, 166.66, 166.66, 166.68].
    // 500 on 10 Oct, spread 200 + 150 + 150: its two moves borrow from Nov and Dec into Oct.
    const t = await h.expense(500, category, '2026-10-10', { description__user: 'sofa' })
    await vi.waitFor(() => expect(h.store.transactions.some((x) => x.id === t.id)).toBe(true))
    await h.store.spread(furniture, t, [200, 150, 150])
    // Moved to 3 Nov: the shown period (Nov) now holds it, and one old move took 150 out of Nov.
    await useTransactionsStore().update(t.id, {
      transaction_at: localMoment('2026-11-03T09:00:00.000+01:00', 'Europe/Berlin'),
    })
    await vi.waitFor(() => expect(rowOf(t.id).converted).toBe(500))
    await h.mount(SpreadDialog, {
      props: { visible: true, budgetId: furniture, row: rowOf(t.id) },
    })
    expect(document.querySelector('.p-dialog-title')!.textContent).toBe('Redo the spread')
    expect(
      [...document.querySelectorAll<HTMLInputElement>('input[id^=spread-]')].map((i) => i.value),
    ).toEqual(['200.00', '150.00', '150.00'])
  })

  it('PILE-08.9 saving a redo replaces the old moves with the new ones', async () => {
    const { t, row } = await spreadThenRaised()
    const w = await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    button('Save').click()
    await settle()
    const live = await h.repos.moves.list()
    expect(live).toHaveLength(2)
    expect(live.every((m) => m.spread_of === t.id && m.amount.value === 20000)).toBe(true)
    const all = await h.db.exec('SELECT id FROM budget_moves')
    expect(all).toHaveLength(4)
    expect(w.emitted('saved')).toEqual([[]])
  })

  it('PILE-08.9 the amount changes twice, each time redone: the prefill fits the amount of that moment', async () => {
    const { t } = await spreadThenRaised() // 500 spread 200+150+150, then 600
    const setAmount = async (euros: number) => {
      const amount = moneyAmount(euros * 100, 2, 'EUR')
      await useTransactionsStore().update(t.id, {
        amount__from: amount,
        amount__to: amount,
        categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
      })
      await vi.waitFor(() => expect(rowOf(t.id).converted).toBe(euros))
    }
    const saved: number[] = []
    const redo = async (expected: string[], save: boolean) => {
      const w = await h.mount(SpreadDialog, {
        props: { visible: true, budgetId: furniture, row: rowOf(t.id) },
      })
      expect(document.querySelector('.p-dialog-title')!.textContent).toBe('Redo the spread')
      expect(
        [...document.querySelectorAll<HTMLInputElement>('input[id^=spread-]')].map((i) => i.value),
      ).toEqual(expected)
      if (save) {
        button('Save').click()
        await settle()
        saved.push(w.emitted('saved')?.length ?? 0)
      }
      w.unmount()
      document.body.innerHTML = ''
    }
    await redo(['200.00', '200.00', '200.00'], true)
    expect((await h.repos.moves.list()).map((m) => m.amount.value)).toEqual([20000, 20000])

    await setAmount(450)
    await redo(['200.00', '125.00', '125.00'], true)
    expect((await h.repos.moves.list()).map((m) => m.amount.value)).toEqual([12500, 12500])

    await setAmount(700)
    await redo(['200.00', '166.66', '166.66', '166.68'], false)
    expect(saved).toEqual([1, 1])
  })

  it('PILE-08.9 cancelling a redo leaves the old moves', async () => {
    const { row } = await spreadThenRaised()
    const before = (await h.repos.moves.list()).map((m) => m.id)
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    button('Cancel').click()
    await settle()
    expect((await h.repos.moves.list()).map((m) => m.id)).toEqual(before)
  })

  it("prefills 200, 150, 150 with the periods' labels", async () => {
    const { row } = await sofa()
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    expect(pageText()).toContain('sofa')
    expect(pageText()).toContain('500.00€')
    expect([0, 1, 2].map((i) => input(`spread-${i}`).value)).toEqual(['200.00', '150.00', '150.00'])
    expect(input('spread-3')).toBeNull()
    const label = (i: number) =>
      document.querySelector(`label[for=spread-${i}]`)!.textContent!.trim()
    expect(label(0)).toBe('1 Nov – 30 Nov (this period)')
    expect(label(1)).toBe('1 Dec – 31 Dec')
    expect(label(2)).toBe('1 Jan – 31 Jan 2027')
  })

  it('writes moves noted Spread: sofa', async () => {
    const { t, row } = await sofa()
    const w = await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    button('Save').click()
    await settle()
    const moves = await h.repos.moves.list()
    expect(moves).toHaveLength(2)
    for (const m of moves) {
      expect(m).toMatchObject({
        from_budget_id: furniture,
        to_budget_id: furniture,
        to_date: '2026-11-10',
        note: 'Spread: sofa',
        spread_of: t.id,
      })
      expect(m.amount).toEqual({ value: 15000, scale: 2, currency: 'EUR' })
    }
    // Each later period named by its middle day (final review L1).
    expect(moves.map((m) => m.from_date)).toEqual(['2026-12-16', '2027-01-16'])
    expect(h.store.view(furniture)!.shown!.ledger.available).toBe(500)
    expect(w.emitted('saved')).toEqual([[]])
  })

  it("the Spread header is the transaction's row", async () => {
    const cafe = (await held.tags!.create({ kind: 'merchant', name: 'Demo Corner Cafe' })).id
    const t = await h.expense(500, category, '2026-11-10', {
      merchant_id: cafe,
      description__user: 'sofa',
    })
    await h.mount(SpreadDialog, {
      props: { visible: true, budgetId: furniture, row: rowOf(t.id) },
    })
    const item = document.querySelector(`.p-dialog form li[data-id="${t.id}"]`)
    expect(item).not.toBeNull()
    // The row's title is the merchant, as on the Transactions page; its Button is off.
    expect(item!.textContent).toContain('Demo Corner Cafe')
    expect(item!.querySelector('[data-row-button]')).toBeNull()
    expect(item!.parentElement!.tagName).toBe('UL')
  })

  it('offered shares look derived until typed over, and come back when erased', async () => {
    const { row } = await sofa()
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    const faint = (i: number) => input(`spread-${i}`).classList.contains(DERIVED_CLASS)
    expect([0, 1, 2].map(faint)).toEqual([true, true, true])
    expect(input('spread-0').title).toBe("This period's room, from the limit")
    await type('spread-2', '160')
    expect([0, 1, 2].map(faint)).toEqual([true, true, false])
    expect(input('spread-2').title).toBe('')
    // Erased: back to the offer.
    await type('spread-2', '')
    input('spread-2').dispatchEvent(new Event('change'))
    await settle()
    expect(input('spread-2').value).toBe('150.00')
    expect(faint(2)).toBe(true)
  })

  it('a typed share has a reset button that brings the offer back', async () => {
    const { row } = await sofa()
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    expect(document.querySelector('[aria-label^="Reset share"]')).toBeNull()
    await type('spread-2', '160')
    // Labelled "Reset" where there is room (md up), the icon alone on a phone.
    const label = button('Reset share 3 to the offered value').querySelector('.p-button-label')
    expect(label?.textContent).toBe('Reset')
    expect(label?.className).toContain('hidden md:inline')
    // Hidden until hover only from md up: a touch screen has no hover.
    const classes = button('Reset share 3 to the offered value').className.split(/\s+/)
    expect(classes).toContain('md:opacity-0')
    expect(classes).not.toContain('opacity-0')
    button('Reset share 3 to the offered value').click()
    await settle()
    expect(input('spread-2').value).toBe('150.00')
    expect(input('spread-2').classList.contains(DERIVED_CLASS)).toBe(true)
    expect(document.querySelector('[aria-label^="Reset share"]')).toBeNull()
  })

  it('adds and removes periods', async () => {
    const { row } = await sofa()
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    button('Add a period').click()
    await settle()
    expect(input('spread-3')).not.toBeNull()
    button('Remove the last period').click()
    button('Remove the last period').click()
    await settle()
    expect(input('spread-2')).toBeNull()
    expect(button('Remove the last period').disabled).toBe(true)
  })

  it('refuses shares that do not add up', async () => {
    const { row } = await sofa()
    const w = await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    await typeAll(['200', '150', '130'])
    button('Save').click()
    await settle()
    expect(pageText()).toContain('The shares add up to 480.00€, not 500.00€.')
    // A refusal shows as the app's other dialogs show theirs.
    expect(document.querySelector('.p-message-error')?.textContent).toContain('not 500.00€')
    expect(await h.repos.moves.list()).toEqual([])
    expect(w.emitted('saved')).toBeUndefined()
  })

  it('names a purchase in another currency by its own amount, the converted one as such', async () => {
    await held.appliedRates!.setManual('2026-11-10', 'EUR', 'KZT', 500)
    const t = await h.expense(moneyAmount(25000000, 2, 'KZT'), category, '2026-11-10', {
      description__user: 'sofa',
    })
    await h.store.load()
    const found = rowOf(t.id)
    expect(found.converted).toBe(500)
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row: found } })
    const purchase = document.querySelector('[data-purchase]')!.textContent!.replace(/\s+/g, ' ')
    expect(purchase).toContain(formatMoney(moneyAmount(25000000, 2, 'KZT')))
    expect(purchase).toContain(`≈ ${formatApprox({ value: 500, currency: 'EUR' })}`)
  })

  it("names the total to spread in the budget's currency when the purchase is in another", async () => {
    await held.appliedRates!.setManual('2026-11-10', 'EUR', 'KZT', 500)
    const t = await h.expense(moneyAmount(25000000, 2, 'KZT'), category, '2026-11-10', {
      description__user: 'sofa',
    })
    await h.store.load()
    await h.mount(SpreadDialog, {
      props: { visible: true, budgetId: furniture, row: rowOf(t.id) },
    })
    const line = document.querySelector('[data-to-spread]')
    expect(line).not.toBeNull()
    expect(line!.textContent!.replace(/\s+/g, ' ')).toContain(
      `To spread: ≈ ${formatApprox({ value: 500, currency: 'EUR' })}`,
    )
  })

  it('shows no to-spread line for a purchase in the budget currency', async () => {
    const { row } = await sofa()
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    expect(document.querySelector('[data-to-spread]')).toBeNull()
  })

  it('hides the purchase under Hide amounts', async () => {
    const { row } = await sofa()
    useLayoutStore().hideAmounts = true
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    expect(pageText()).toContain('sofa')
    expect(document.querySelector('[data-purchase]')!.textContent).not.toContain('500')
    useLayoutStore().hideAmounts = false
  })

  it('puts no amount in any title or aria-label under Hide amounts', async () => {
    const { row } = await sofa()
    useLayoutStore().hideAmounts = true
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    await type('spread-0', '5')
    const named = [...document.querySelectorAll('[title], [aria-label]')].flatMap((e) => [
      e.getAttribute('title') ?? '',
      e.getAttribute('aria-label') ?? '',
    ])
    expect(named.some((t) => t.includes('Back to the offered value'))).toBe(true)
    expect(named.filter((t) => /\d+[.,]\d\d/.test(t))).toEqual([])
    expect(document.querySelector('#spread-2')!.getAttribute('title')).toBe(
      'The rest of the purchase',
    )
    useLayoutStore().hideAmounts = false
  })

  it('masks the amounts of the sum message and the footer refusal under Hide amounts', async () => {
    const { row } = await sofa()
    useLayoutStore().hideAmounts = true
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    await typeAll(['100', '100', '280'])
    await settle()
    const message = document.querySelector('[data-sum-message]')!.textContent!
    expect(message).toContain('The shares add up to')
    expect(message).not.toMatch(/\d+[.,]\d\d/)
    await button('Save').click()
    await settle()
    const refusal = document.querySelector('[data-refusal]')!.textContent!
    expect(refusal).toContain('The shares add up to')
    expect(refusal).not.toMatch(/\d+[.,]\d\d/)
    useLayoutStore().hideAmounts = false
  })

  it('says why when there is no rate', async () => {
    const t = await h.expense(moneyAmount(250000, 2, 'KZT'), category, '2026-11-10')
    const found = rowOf(t.id)
    expect(found.converted).toBeNull()
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row: found } })
    expect(pageText()).toContain('No KZT → EUR rate yet: the purchase cannot be spread.')
    expect(document.querySelector('.p-message')?.textContent).toContain('No KZT → EUR rate yet')
    expect(input('spread-0')).toBeNull()
  })

  it('says why when there is no limit', async () => {
    h.tick()
    const open = (
      await h.store.createBudget(
        { name: 'Open', colour: null, icon: null },
        settings({ rule: allOf(tagCondition(category)), period_id: h.ids.month, limit: null }),
        '2026-10-01',
      )
    ).id
    const t = await h.expense(500, category, '2026-11-10')
    await h.mount(SpreadDialog, {
      props: { visible: true, budgetId: open, row: rowOf(t.id, open) },
    })
    expect(pageText()).toContain('Spread needs a limit to fill the periods.')
  })

  it('shares that do not add up focus the last share, and the footer says why', async () => {
    const { row } = await sofa()
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    await typeAll(['200', '150', '130'])
    button('Save').click()
    await settle()
    expect(document.activeElement).toBe(input('spread-2'))
    expect(input('spread-2').getAttribute('aria-invalid')).toBe('true')
    expect(document.querySelector('[data-refusal]')?.textContent?.trim()).toBe(
      'The shares add up to 480.00€, not 500.00€.',
    )
    expect(
      document.querySelector('[data-refusal]')!.closest('[data-form-footer]')?.className,
    ).toContain(STICKY_FOOTER)
  })

  it("Cancel on a changed form asks 'Discard your changes?'", async () => {
    const w = await sofaDialog()
    expect(pageText()).not.toContain('Discard your changes?')
    await type('spread-0', '100')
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
    const w = await sofaDialog()
    button('Cancel').click()
    await settle()
    expect(pageText()).not.toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('an added period asks before Cancel closes', async () => {
    const w = await sofaDialog()
    button('Add a period').click()
    await settle()
    button('Cancel').click()
    await settle()
    expect(pageText()).toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toBeUndefined()
  })

  it('the last share follows the others', async () => {
    const t = await h.expense(54.69, category, '2026-11-10', { description__user: 'lamp' })
    await h.mount(SpreadDialog, {
      props: { visible: true, budgetId: furniture, row: rowOf(t.id) },
    })
    button('Add a period').click()
    await settle()
    const last = () => input('spread-1')
    expect(last().value).toBe('0.00')
    await type('spread-0', '30')
    expect(last().value).toBe('24.69')
    expect(last().classList.contains(DERIVED_CLASS)).toBe(true)
    expect(last().title).toBe('The rest of 54.69€')
    // Typed over: it stays, with a reset that brings the rest back.
    await type('spread-1', '10')
    expect(last().classList.contains(DERIVED_CLASS)).toBe(false)
    await type('spread-0', '31')
    expect(last().value).toBe('10')
    button('Reset share 2 to the offered value').click()
    await settle()
    expect(last().value).toBe('23.69')
    expect(last().classList.contains(DERIVED_CLASS)).toBe(true)
    // Erased: back to the rest too.
    await type('spread-1', '')
    last().dispatchEvent(new Event('change'))
    await settle()
    expect(last().value).toBe('23.69')
  })

  it('a derived last share is no change for the discard guard', async () => {
    const w = await sofaDialog()
    // Only the first share is typed: the derived last share moves with it.
    await type('spread-0', '100')
    expect(input('spread-2').value).toBe('250.00')
    expect(input('spread-2').classList.contains(DERIVED_CLASS)).toBe(true)
    // The first share goes back to the offer: nothing typed is left and the
    // derived last share is back at the opened value, so Cancel just closes.
    button('Reset share 1 to the offered value').click()
    await settle()
    expect(input('spread-2').value).toBe('150.00')
    button('Cancel').click()
    await settle()
    expect(pageText()).not.toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('a share that was last keeps its rest, and its title says so', async () => {
    const t = await h.expense(54.69, category, '2026-11-10', { description__user: 'lamp' })
    await h.mount(SpreadDialog, {
      props: { visible: true, budgetId: furniture, row: rowOf(t.id) },
    })
    button('Add a period').click()
    await settle()
    await type('spread-0', '30')
    expect(input('spread-1').value).toBe('24.69')
    expect(input('spread-1').title).toBe('The rest of 54.69€')
    button('Add a period').click()
    await settle()
    expect(input('spread-1').value).toBe('24.69')
    expect(input('spread-1').classList.contains(DERIVED_CLASS)).toBe(true)
    expect(input('spread-1').title).toBe('The rest of 54.69€, kept when a period was added')
  })

  it('the sum error waits until every share is typed', async () => {
    const { row } = await sofa()
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    await type('spread-0', '100')
    // The last share took the rest, so the sum holds.
    expect(input('spread-2').value).toBe('250.00')
    button('Save').click()
    await settle()
    expect(pageText()).not.toContain('The shares add up to')
    expect((await h.repos.moves.list()).length).toBe(2)
  })

  it('the sum message shows once every share is typed, before Save', async () => {
    const { row } = await sofa()
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    await type('spread-0', '100')
    await type('spread-1', '100')
    // The last share still follows the others: the sum cannot be off.
    expect(pageText()).not.toContain('The shares add up to')
    await type('spread-2', '100')
    expect(document.querySelector('[data-sum-message]')?.textContent).toContain(
      'The shares add up to 300.00€, not 500.00€.',
    )
    // Beside the shares, not in the footer: nothing was refused yet.
    expect(document.querySelector('[data-refusal]')).toBeNull()
    expect(input('spread-2').getAttribute('aria-invalid')).toBe('true')
  })

  it('a refused Save says the sum twice: with the shares and in the footer line', async () => {
    const { row } = await sofa()
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    await typeAll(['100', '100', '100'])
    button('Save').click()
    await settle()
    const text = 'The shares add up to 300.00€, not 500.00€.'
    expect(document.querySelectorAll('.p-message-error')).toHaveLength(1)
    expect(document.querySelector('.p-message-error')!.closest('[data-form-footer]')).toBeNull()
    expect(document.querySelector('[data-refusal]')!.closest('[data-form-footer]')).not.toBeNull()
    expect(document.body.textContent!.split(text)).toHaveLength(3)
  })

  it('every share typed and not adding up is refused', async () => {
    const { row } = await sofa()
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    await typeAll(['100', '100', '100'])
    button('Save').click()
    await settle()
    expect(pageText()).toContain('The shares add up to 300.00€, not 500.00€.')
    expect(await h.repos.moves.list()).toEqual([])
  })

  it('refuses other shares that already exceed the purchase', async () => {
    const { row } = await sofa()
    await h.mount(SpreadDialog, { props: { visible: true, budgetId: furniture, row } })
    await type('spread-0', '400')
    await type('spread-1', '400')
    expect(input('spread-2').value).toBe('-300.00')
    button('Save').click()
    await settle()
    expect(pageText()).toContain('The other shares add up to more than 500.00€.')
    expect(await h.repos.moves.list()).toEqual([])
  })
})
