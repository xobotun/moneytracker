import { config, type VueWrapper } from '@vue/test-utils'
import Popover from 'primevue/popover'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { button, pageText, settle, tick } from '@/components/tags/__tests__/dom'
import { formatApprox } from '@/format/currency'
import CountInDialog from '../CountInDialog.vue'
import { held } from './dbInitMock'
import { setupHarness, teardownHarness, type Harness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
let tools: ShortId
let coffee: ShortId
/** A budget that counts only #work, so the harness's food rows are candidates. */
let workOnly: ShortId
beforeEach(async () => {
  h = await setupHarness()
  h.tick()
  tools = (await held.tags!.create({ kind: 'category', name: 'Tools' })).id
  h.tick()
  coffee = (await held.tags!.create({ kind: 'category', name: 'Coffee' })).id
  workOnly = h.ids.workMoney
})
afterEach(() => teardownHarness(h))

const open = () => h.mount(CountInDialog, { props: { visible: true, budgetId: workOnly } })
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-transaction-item]')]

/** Opens the Filter panel (jsdom runs no transitions: its show event is played). */
async function openPanel(w: VueWrapper) {
  button('Filter').click()
  await settle()
  w.findComponent(Popover).vm.$emit('show')
  await settle()
}

describe('CountInDialog', () => {
  it('candidates are the shared row, with category and converted amount', async () => {
    await held.appliedRates!.setManual('2026-11-10', 'EUR', 'KZT', 500)
    await h.expense(moneyAmount(2500000, 2, 'KZT'), tools, '2026-11-10', {
      description__user: 'drill',
    })
    await h.store.load()
    await open()
    // The harness's three food expenses are candidates too (Work money counts #work only).
    expect(rows()).toHaveLength(4)
    const row = rows().find((r) => r.textContent!.includes('drill'))!
    expect(row.tagName).toBe('LI')
    expect(row.closest('ul')).not.toBeNull()
    expect(row.textContent).toContain('drill')
    expect(row.textContent).toContain('Tools')
    expect(row.textContent!.replace(/\s+/g, ' ')).toContain(
      `≈ ${formatApprox({ value: 50, currency: 'EUR' })}`,
    )
    // Under a day header, and the row's button is named for what it does.
    expect(document.querySelector('[data-day-header]')!.textContent).toContain('10 Nov')
    expect(document.querySelector('button[aria-label="Count drill in Work money"]')).not.toBeNull()
  })

  it("a day's header names the day, then its date, with a space between", async () => {
    // The harness's today is 14 Nov 2026.
    await h.expense(moneyAmount(1000, 2, 'EUR'), tools, '2026-11-14', { description__user: 'now' })
    await h.expense(moneyAmount(1000, 2, 'EUR'), tools, '2026-11-13', { description__user: 'then' })
    await h.store.load()
    await open()
    const headers = [...document.querySelectorAll('[data-day-header]')].map((e) => e.textContent)
    expect(headers[0]).toMatch(/^Today\s+\S/)
    expect(headers[1]).toMatch(/^Yesterday\s+\S/)
    // As the Transactions page's header reads: the name, a space, the date.
    expect(document.querySelector('[data-day-header]')!.textContent).toBe('Today Sat, 14 Nov')
  })

  it('the Filter panel narrows the candidates', async () => {
    await h.expense(10, tools, '2026-11-10', { description__user: 'drill' })
    await h.expense(20, coffee, '2026-11-09', { description__user: 'latte' })
    const w = await open()
    expect(rows()).toHaveLength(5)
    await openPanel(w)
    // Opened by a click that does not bubble: in jsdom the panel takes one reaching the document for a click outside.
    document
      .querySelector('#transactions-filter-category')!
      .closest('.p-multiselect')!
      .dispatchEvent(new MouseEvent('click', { bubbles: false }))
    await settle()
    await tick('transactions-filter-category', 'Tools')
    expect(rows()).toHaveLength(1)
    expect(rows()[0]!.textContent).toContain('drill')
    expect(pageText()).not.toContain('latte')
    // Its chip is there, and removing it brings the other row back.
    document.querySelector<HTMLElement>('button[aria-label^="Remove filter Category"]')!.click()
    await settle()
    expect(rows()).toHaveLength(5)
  })

  it('the search box finds a description the way the page does', async () => {
    await h.expense(10, tools, '2026-11-10', { description__user: 'drill' })
    await h.expense(20, coffee, '2026-11-09', { description__user: 'latte' })
    await open()
    const box = document.querySelector<HTMLInputElement>('#count-in-search')!
    box.value = 'latte'
    box.dispatchEvent(new Event('input'))
    await settle()
    expect(rows()).toHaveLength(1)
    expect(rows()[0]!.textContent).toContain('latte')
  })

  it("the search box finds the bank's text of an imported row, as the page does", async () => {
    await h.expense(10, tools, '2026-11-10', {
      description__user: 'drill',
      description__auto: { text: 'CARD PAYMENT HARDWARE' },
    })
    await h.expense(20, coffee, '2026-11-09', { description__auto: { other: 1 } })
    await open()
    const box = document.querySelector<HTMLInputElement>('#count-in-search')!
    box.value = 'hardware'
    box.dispatchEvent(new Event('input'))
    await settle()
    expect(rows()).toHaveLength(1)
    expect(rows()[0]!.textContent).toContain('drill')
  })

  it('TZ-07.8 picking a row counts it in', async () => {
    const t = await h.expense(10, tools, '2026-11-10', { description__user: 'drill' })
    const w = await open()
    expect(
      h.store.view(workOnly)!.rows.some((r) => r.transaction_id === t.id && r.placement.counted),
    ).toBe(false)
    document.querySelector<HTMLElement>('button[aria-label="Count drill in Work money"]')!.click()
    await settle()
    await vi.waitFor(() => {
      expect(
        h.store.view(workOnly)!.rows.some((r) => r.transaction_id === t.id && r.placement.counted),
      ).toBe(true)
    })
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  describe('with real transitions (a Dialog listens for Escape once it has entered)', () => {
    const stubs = config.global.stubs
    beforeEach(() => {
      config.global.stubs = { ...stubs, transition: false }
    })
    afterEach(() => {
      config.global.stubs = stubs
    })

    it('Escape in the Filter panel closes the panel, not the dialog', async () => {
      const w = await open()
      await openPanel(w)
      const body = document.querySelector('.p-popover-content > div')!
      body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }),
      )
      await settle()
      await new Promise((r) => setTimeout(r, 10))
      expect(w.emitted('update:visible')).toBeUndefined()
      // With the panel closed, Escape closes the dialog as before.
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' }))
      await settle()
      expect(w.emitted('update:visible')).toEqual([[false]])
    })
  })
})
