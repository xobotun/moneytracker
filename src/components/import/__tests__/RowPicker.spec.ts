import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from '@/components/tags/__tests__/dom'
import { moneyAmount } from '@/db/MoneyAmount'
import { formatMoney } from '@/format/currency'
import { csv } from '@/import/__tests__/csvFixtures'
import { useLayoutStore } from '@/stores/layout'
import RowPicker from '../RowPicker.vue'
import {
  cardPayment,
  CURRENT_PART,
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

const money = (cents: number) => formatMoney(moneyAmount(cents, 2, 'EUR'))
const squeeze = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()

const dialog = () => document.querySelector('[role=dialog]')!
const rows = () => [...dialog().querySelectorAll('[data-pick-row]')]
const rowIds = () => rows().map((r) => r.getAttribute('data-pick-row'))
const rowOf = (id: string) => dialog().querySelector(`[data-pick-row="${id}"]`)!
async function choose(id: string) {
  ;(rowOf(id).querySelector('[data-row-button]') as HTMLButtonElement).click()
  await settle()
}
const dialogButton = (label: string) =>
  [...dialog().querySelectorAll('button')].find((b) => squeeze(b.textContent) === label)!

const picker = (refs: string[]) => h.mount(RowPicker, { props: { refs } })

describe('RowPicker', () => {
  it('lists Pavel’s rows of the account around the line’s day, newest first, under their days', async () => {
    const m = await h.month()
    await picker([m.refs.lidlFar])
    expect(squeeze(dialog().querySelector('[data-intro]')?.textContent)).toBe(
      'Your rows of Revolut EUR from 26 Oct to 23 Nov, newest first.',
    )
    expect(rowIds()).toEqual([
      m.rows.lidl.id,
      m.rows.uberLate.id,
      m.rows.uberEarly.id,
      m.rows.rewe.id,
    ])
    expect(
      [...dialog().querySelectorAll('[data-day-header]')].map((d) => squeeze(d.textContent)),
    ).toEqual(['Mon, 9 Nov', 'Sat, 7 Nov', 'Sun, 1 Nov'])
    expect(squeeze(rowOf(m.rows.lidl.id).querySelector('[data-gap]')?.textContent)).toBe(
      "10 h from the bank's time, same amount",
    )
    // Nothing is chosen yet.
    expect(dialogButton('Use this row').disabled).toBe(true)
  })

  it('the picker reaches beyond the automatic windows', async () => {
    const near = await h.typed(-1830, '2026-11-11 15:30:00', h.ids.household)
    await h.typed(-1830, '2026-11-05 15:30:00', h.ids.household)
    const file = await h.drop(csv(cardPayment('Ararat Market', '2026-11-20 18:31:05', '-18.62')))
    h.tick()
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    await picker([`${file.id}:0`])
    // Nine days away is listed; fifteen days away is not.
    expect(rowIds()).toEqual([near.id])
    expect(squeeze(rowOf(near.id).querySelector('[data-gap]')?.textContent)).toBe(
      "9 days from the bank's time, 1.7 % in euros",
    )
  })

  it('words a whole-number gap without ".0" and gives no percentage over 100 %', async () => {
    // The bank's line is -18.62: 20.86 is 12 % away, 80.00 is 330 % away.
    const twelve = await h.typed(-2086, '2026-11-19 18:31:05', h.ids.household)
    const far = await h.typed(-8000, '2026-11-19 19:31:05', h.ids.household)
    const file = await h.drop(csv(cardPayment('Ararat Market', '2026-11-20 18:31:05', '-18.62')))
    h.tick()
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    await picker([`${file.id}:0`])
    const gap = (id: string) => squeeze(rowOf(id).querySelector('[data-gap]')?.textContent)
    expect(gap(twelve.id)).toMatch(/, 12 % in euros$/)
    expect(gap(far.id)).not.toContain('%')
  })

  it("shows what the bank's line changes, and Use this row confirms", async () => {
    const m = await h.month()
    const w = await picker([m.refs.lidlFar])
    await choose(m.rows.lidl.id)
    expect(rowOf(m.rows.lidl.id).hasAttribute('data-chosen')).toBe(true)
    expect(squeeze(dialog().querySelector('[data-change]')?.textContent)).toBe('19:40 → 09:12')
    dialogButton('Use this row').click()
    await settle()
    expect(w.emitted('picked')).toEqual([[m.rows.lidl.id]])
  })

  it('says when nothing of Pavel’s changes', async () => {
    const m = await h.month()
    await picker([m.refs.uber])
    await choose(m.rows.uberEarly.id)
    expect(squeeze(dialog().querySelector('[data-change]')?.textContent)).toBe(
      'Nothing of yours changes.',
    )
  })

  it('for a selection, the change shown is the lines’ sum', async () => {
    const m = await h.month()
    const w = await picker([m.refs.lidl, m.refs.lidlFar])
    await choose(m.rows.lidl.id)
    expect(squeeze(dialog().querySelector('[data-change]')?.textContent)).toBe(
      `${money(-1240)} → ${money(-2474)}, 9 Nov 19:40 → 3 Nov 18:41`,
    )
    dialogButton('Use this row').click()
    await settle()
    expect(w.emitted('picked')).toEqual([[m.rows.lidl.id]])
    // What the action bar then does (P4): combine the lines and decide the pick on the first. The
    // row becomes what the picker showed.
    h.tick()
    await h.store.combine([m.refs.lidl, m.refs.lidlFar])
    h.tick()
    await h.store.decide(m.refs.lidl, { kind: 'pick', transaction_id: m.rows.lidl.id })
    const preview = h.lineOf(m.refs.lidl).preview!
    expect(preview.id).toBe(m.rows.lidl.id)
    expect(preview.amount__from).toEqual(moneyAmount(2474, 2, 'EUR'))
    expect(preview.transaction_at.local.slice(0, 16)).toBe('2026-11-03T18:41')
  })

  /** A made-up line of Revolut EUR on its own file, the review's line ref. */
  async function lineOn(started: string, amount: string, over: Record<string, string> = {}) {
    const file = await h.drop(csv(cardPayment('Transfer out', started, amount, over)), 'extra.csv')
    h.tick()
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    return `${file.id}:0`
  }

  it('shows a transfer’s far side when it follows the price', async () => {
    const row = await h.typed(98_00, '2026-11-20 12:00:00', h.ids.household, {
      account_id__to: h.ids.cash,
    })
    const ref = await lineOn('2026-11-20 16:00:00', '-100.00', { Fee: '2.00' })
    await picker([ref])
    await choose(row.id)
    // The line takes 100.00 and its 2.00 fee: the row leaves at 102.00, and Cash EUR follows to 100.00.
    expect(squeeze(dialog().querySelector('[data-change]')?.textContent)).toBe(
      `${money(-9800)} → ${money(-10200)}, Cash EUR: ${money(9800)} → ${money(10000)}, 12:00 → 16:00`,
    )
  })

  it('TZ-12.8 TZ-13.2 a row with a date only: its gap by day, no time in its name, and "no time" before the bank’s', async () => {
    const row = await h.typed(-10_00, '2026-11-20 12:00:00', h.ids.household, {
      transaction_at_source: 'date',
    })
    const ref = await lineOn('2026-11-20 16:00:00', '-10.00')
    await picker([ref])
    expect(squeeze(rowOf(row.id).querySelector('[data-gap]')?.textContent)).toBe(
      "on the bank's day, same amount",
    )
    const button = rowOf(row.id).querySelector('[data-row-button]')!
    expect(button.getAttribute('aria-label')).not.toMatch(/\d{1,2}:\d{2}/)
    await choose(row.id)
    expect(squeeze(dialog().querySelector('[data-change]')?.textContent)).toBe('no time → 16:00')
  })

  it('TZ-12.8 leaves the row’s time when the line’s time is midnight UTC', async () => {
    const row = await h.typed(10_00, '2026-11-20 05:30:00', h.ids.household)
    // 01:00:00 Berlin is 00:00:00Z: a time the engine takes for none.
    const ref = await lineOn('2026-11-20 01:00:00', '-10.00')
    await picker([ref])
    await choose(row.id)
    expect(squeeze(dialog().querySelector('[data-change]')?.textContent)).toBe(
      'Nothing of yours changes.',
    )
  })

  it('shows the row as refused when the review would not take it', async () => {
    const m = await h.month()
    vi.spyOn(h.store, 'pickPreview').mockReturnValue(null)
    await picker([m.refs.lidlFar])
    await choose(m.rows.lidl.id)
    expect(dialog().querySelector('[data-change]')).toBeNull()
    expect(squeeze(dialog().querySelector('[data-refusal]')?.textContent)).toBe(
      'The review would not give this row to the bank’s line.',
    )
    expect(dialogButton('Use this row').disabled).toBe(true)
  })

  it('refuses a row another line takes, naming that line', async () => {
    const m = await h.month()
    const w = await picker([m.refs.lidlFar])
    await choose(m.rows.rewe.id)
    expect(squeeze(dialog().querySelector('[data-refusal]')?.textContent)).toBe(
      'This row already takes the bank\'s line "REWE.de" of 1 Nov: decide that line otherwise first.',
    )
    expect(dialog().querySelector('[data-change]')).toBeNull()
    expect(dialogButton('Use this row').disabled).toBe(true)
    dialogButton('Use this row').click()
    await settle()
    expect(w.emitted('picked')).toBeUndefined()
  })

  it('refuses a row on the other side of the line', async () => {
    const income = await h.typed(-500, '2026-11-08 12:00:00', h.ids.interest, {
      account_id__from: null,
      account_id__to: h.ids.revolut,
    })
    const m = await h.month()
    await picker([m.refs.lidlFar])
    await choose(income.id)
    expect(squeeze(dialog().querySelector('[data-refusal]')?.textContent)).toBe(
      "The bank's line takes money out of Revolut EUR; this row puts money in.",
    )
    expect(dialogButton('Use this row').disabled).toBe(true)
  })

  it('closes on Cancel', async () => {
    const m = await h.month()
    const w = await picker([m.refs.lidlFar])
    dialogButton('Cancel').click()
    await settle()
    expect(w.emitted('close')).toHaveLength(1)
    expect(w.emitted('picked')).toBeUndefined()
  })

  it('hides amounts', async () => {
    const m = await h.month()
    await useLayoutStore().setHideAmounts(true)
    await picker([m.refs.lidl, m.refs.lidlFar])
    await choose(m.rows.lidl.id)
    const said = [
      dialog().textContent ?? '',
      ...[...dialog().querySelectorAll('[title], [aria-label]')].flatMap((e) => [
        e.getAttribute('title') ?? '',
        e.getAttribute('aria-label') ?? '',
      ]),
    ].join(' ')
    for (const digits of ['12.40', '24.74', '31.20', '7.90']) expect(said).not.toContain(digits)
    expect(squeeze(dialog().querySelector('[data-change]')?.textContent)).toBe(
      '••• → •••, 9 Nov 19:40 → 3 Nov 18:41',
    )
    for (const b of dialog().querySelectorAll('button')) {
      expect(b.getAttribute('aria-label') ?? '').not.toMatch(/\d+[.,]\d{2}/)
    }
  })
})
