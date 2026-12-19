import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as vh } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { DERIVED_CLASS } from '@/components/derived'
import { pageText, settle } from '@/components/tags/__tests__/dom'
import type { UUID } from '@/db/uuid'
import { formatShortDate } from '@/format/date'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { useImportStore } from '@/stores/importReview'
import { useLayoutStore } from '@/stores/layout'
import { useTransactionsStore } from '@/stores/transactions'
import ImportActionBar from '../ImportActionBar.vue'
import ReviewHeader from '../ReviewHeader.vue'
import ReviewList from '../ReviewList.vue'
import {
  cardPayment,
  CURRENT_PART,
  IMPORT_HARNESS_NOW,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
  type ImportHarnessMonth,
} from './harness'

/** Today in the harness: 28 Nov 2026. */
const TODAY = IMPORT_HARNESS_NOW.toISOString().slice(0, 10)

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

/** The list as the page gives it: the store's review, followed as it changes. */
const Host = defineComponent({
  emits: ['open'],
  setup(_, { emit }) {
    const store = useImportStore()
    return () =>
      store.review === null
        ? null
        : vh(ReviewList, { review: store.review, onOpen: (ref: string) => emit('open', ref) })
  },
})

/** The header, the list and the bar together, as the page shows the review. */
const Page = defineComponent({
  setup() {
    const store = useImportStore()
    return () =>
      store.review === null
        ? null
        : vh('div', [
            vh(ReviewHeader, { review: store.review, files: store.files }),
            vh(ReviewList, { review: store.review }),
            vh(ImportActionBar, { review: store.review }),
          ])
  },
})

const rowOf = (ref: string) =>
  document.querySelector<HTMLElement>(`[data-review-line][data-ref="${ref}"]`)
const boxOf = (ref: string) => rowOf(ref)!.querySelector<HTMLInputElement>('[data-line-box] input')
const ticked = (ref: string) => h.lineOf(ref).ticked
const groupEl = (group: string) =>
  document.querySelector<HTMLElement>(`[data-review-group="${group}"]`)
const titles = () =>
  [...document.querySelectorAll('[data-group-title]')].map((e) => e.textContent!.trim())
const buttonIn = (root: Element, text: string) =>
  [...root.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text,
  )

/** Clicks a line's box, with Shift held or not, as a browser does. */
async function clickBox(ref: string, shiftKey = false): Promise<void> {
  h.tick()
  boxOf(ref)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey }))
  await settle()
}

/** The month, every line unticked: a selection starts from nothing. */
async function monthUnticked(): Promise<ImportHarnessMonth> {
  const m = await h.month()
  const all = h.store.review!.lines.flatMap((l) => l.refs)
  h.tick()
  await h.store.setTicked(all, false)
  return m
}

/** A touch held on `el` for `ms`, then let go, as a finger does. */
async function press(el: Element, ms = 550): Promise<void> {
  const event = (type: string) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
    Object.defineProperties(e, { pointerId: { value: 3 }, pointerType: { value: 'touch' } })
    return e
  }
  h.tick()
  el.dispatchEvent(event('pointerdown'))
  await new Promise((r) => setTimeout(r, ms))
  el.dispatchEvent(event('pointerup'))
  // The click a touch ends with.
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await settle()
}

describe('ReviewList', () => {
  it('draws the groups in order, the last three folded, in Pavel’s words', async () => {
    const m = await h.month()
    await h.mount(Host)
    // Completes a pending one and Seen before have no line this month.
    expect(titles()).toEqual([
      'Waits for you',
      'New',
      'Transfer pairs',
      'Adds to your row',
      'Dropped',
    ])
    for (const g of ['waits', 'new', 'pair']) {
      expect(groupEl(g)!.querySelectorAll('[data-review-line]').length).toBeGreaterThan(0)
    }
    for (const g of ['adds', 'dropped']) {
      expect(groupEl(g)!.querySelectorAll('[data-review-line]')).toHaveLength(0)
      expect(buttonIn(groupEl(g)!, 'Unfold')).toBeDefined()
    }
    // The filter counts each group's lines.
    expect(pageText()).toContain('Waits for you 4')
    const text = pageText()
    for (const word of ['Join', 'Skip', 'Import as new', 'If ticked'])
      expect(text).not.toContain(word)
    // A waiting line says what importing it without deciding does.
    expect(rowOf(m.refs.lidlFar)!.textContent).toContain('Default: two separate transactions')
    // Unfold shows the folded group's lines.
    h.tick()
    buttonIn(groupEl('adds')!, 'Unfold')!.click()
    await settle()
    expect(rowOf(m.refs.rewe)).not.toBeNull()
  })

  it('"Adds to your row" says what its lines change of your rows, and that nothing changes only when nothing does (call 5)', async () => {
    const aboutAdds = () =>
      groupEl('adds')!.querySelector('[data-group-about]')!.textContent!.trim()
    // The month's one add (REWE.de onto his Rewe row) changes nothing of his.
    await h.month()
    const w = await h.mount(Host)
    expect(aboutAdds()).toBe(
      'Each is a row you typed: the line adds the bank’s data to it, and nothing of yours changes.',
    )
    // His rows of two card payments with a fee of 0.15: one holds the till's price (the fee is
    // added, the total rises to what left the account), one holds what left it (the fee splits off);
    // and a kiosk payment typed at 12:01 that the bank made at 12:00:40 (its minute moves).
    await h.typed(-1493, '2026-11-12 12:00:00', h.ids.groceries)
    await h.typed(-1508, '2026-11-13 12:00:00', h.ids.groceries)
    await h.typed(-999, '2026-11-14 12:01:00', h.ids.groceries)
    const file = await h.drop(
      csv(
        cardPayment('Corner Shop', '2026-11-12 12:00:00', '-14.93', { Fee: '0.15' }),
        cardPayment('Bakery', '2026-11-13 12:00:00', '-14.93', { Fee: '0.15' }),
        cardPayment('Kiosk', '2026-11-14 12:00:40', '-9.99'),
      ),
      'fees.csv',
    )
    h.tick()
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    await settle()
    for (const ref of [`${file.id}:0`, `${file.id}:1`, `${file.id}:2`])
      expect(h.lineOf(ref)).toMatchObject({ group: 'adds', proposal: { action: 'add' } })
    expect(aboutAdds()).toBe(
      'Each is a row you typed: the line adds the bank’s data to it; on 1 of them the total changes to match the bank, on 1 of them the fee becomes a part of its own, and on 1 of them the time changes to match the bank.',
    )
    w.unmount()
  })

  it('MATCH-14.15 a row that follows a choice on another line draws it faint, its hover naming that line', async () => {
    const file = await h.drop(
      csv(
        cardPayment('Kiosk', '2026-11-03 12:00:00', '-3.00'),
        cardPayment('Kiosk', '2026-11-04 12:00:00', '-4.00'),
      ),
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const [first, second] = [`${file.id}:0`, `${file.id}:1`]
    await h.store.keep(first, h.editOf(h.lineOf(first), h.ids.household), { always: false })
    await h.mount(Host)
    // No merchant: the row is called by its category, the one picked on the first line.
    const title = rowOf(second)!.querySelector('[data-title]')!
    expect(title.textContent).toBe('Household')
    expect(title.classList.contains(DERIVED_CLASS)).toBe(true)
    expect(title.getAttribute('title')).toBe(
      `from your choice on the Kiosk line of ${formatShortDate('2026-11-03', TODAY)}`,
    )
    // The line it follows is Pavel's own: drawn as typed.
    const own = rowOf(first)!.querySelector('[data-title]')!
    expect(own.textContent).toBe('Household')
    expect(own.classList.contains(DERIVED_CLASS)).toBe(false)
  })

  it('MATCH-14.17 a row kept with only a note still draws the category it follows faint', async () => {
    const file = await h.drop(
      csv(
        cardPayment('Kiosk', '2026-11-03 12:00:00', '-3.00'),
        cardPayment('Kiosk', '2026-11-04 12:00:00', '-4.00'),
      ),
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const [first, second] = [`${file.id}:0`, `${file.id}:1`]
    await h.store.keep(first, h.editOf(h.lineOf(first), h.ids.household), { always: false })
    const p = h.lineOf(second).proposal
    if (p?.action !== 'create') throw new Error('no create proposal')
    await h.store.keep(
      second,
      { input: { ...p.input, description__user: 'for the flat' }, newTags: [] },
      { always: false },
    )
    await h.mount(Host)
    const chip = rowOf(second)!.querySelector('[data-tag-chip]')!
    expect(chip.textContent).toContain('Household')
    expect(chip.classList.contains(DERIVED_CLASS)).toBe(true)
    expect(chip.getAttribute('title')).toBe(
      `from your choice on the Kiosk line of ${formatShortDate('2026-11-03', TODAY)}`,
    )
  })

  it('a row is the Transactions row with its guesses faint and their source on hover', async () => {
    const m = await h.month()
    await h.mount(Host)
    const lidl = rowOf(m.refs.lidl)!
    expect(lidl.querySelector('[data-transaction-item]')).not.toBeNull()
    // No merchant: the row is called by its category, which the earlier Lidl line gave.
    const title = lidl.querySelector('[data-title]')!
    expect(title.textContent).toBe('Groceries')
    expect(title.classList.contains(DERIVED_CLASS)).toBe(true)
    expect(title.getAttribute('title')).toBe('from 1 earlier Lidl line')
    const chip = lidl.querySelector('[data-tag-chip]')!
    expect(chip.classList.contains(DERIVED_CLASS)).toBe(true)
    expect(chip.getAttribute('title')).toBe('from 1 earlier Lidl line')
    // The review has no day headers: the note leads with the line's day, then the bank's text
    // as the bank states it (the account is in line 2 already).
    expect(lidl.querySelector('[data-bank]')!.textContent).toBe(
      `${formatShortDate('2026-11-03', TODAY)} · Lidl`,
    )
    // "Default: …" goes beside Decide (a waiting line's, or an add to a transfer of Pavel's); a
    // New row, or an add to a row that is no transfer, says what it does in its reason.
    expect(lidl.textContent).not.toContain('Default:')
    // Rewe adds to a row Pavel typed: its merchant is his, drawn in normal text.
    h.tick()
    buttonIn(groupEl('adds')!, 'Unfold')!.click()
    await settle()
    const rewe = rowOf(m.refs.rewe)!.querySelector('[data-title]')!
    expect(rewe.textContent).toBe('Rewe')
    expect(rewe.classList.contains(DERIVED_CLASS)).toBe(false)
    expect(rewe.hasAttribute('title')).toBe(false)
    expect(rowOf(m.refs.rewe)!.textContent).not.toContain('Default:')
  })

  it('a row whose kept edit was made for other lines shows its guesses as a row with no edit does (R5)', async () => {
    const m = await h.month()
    const edit = h.editOf(h.lineOf(m.refs.lidl), h.ids.groceries)
    const titleWith = async (refs: string[]) => {
      await held.staging!.setChoices([{ ref: m.refs.lidl, choice: { edit, edit_refs: refs } }])
      await h.store.load()
      await settle()
      return rowOf(m.refs.lidl)!.querySelector('[data-title]')!
    }
    await h.mount(Host)
    // Made with another line too: not used, so the review's guess is shown, faint, with its source.
    const stale = await titleWith([m.refs.lidl, m.refs.nahkauf])
    expect(stale.textContent).toBe('Groceries')
    expect(stale.classList.contains(DERIVED_CLASS)).toBe(true)
    expect(stale.getAttribute('title')).toBe('from 1 earlier Lidl line')
    // Made for the line alone: Pavel's, in normal text.
    const own = await titleWith([m.refs.lidl])
    expect(own.textContent).toBe('Groceries')
    expect(own.classList.contains(DERIVED_CLASS)).toBe(false)
    expect(own.hasAttribute('title')).toBe(false)
  })

  it('a line with no time of day shows no time in its row nor in its box’s name', async () => {
    // 01:00 in Berlin in November is 00:00 UTC: a booking with no time of day.
    const file = await h.drop(csv(cardPayment('Insurance', '2026-11-20 01:00:00', '-45.00')))
    h.tick()
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    await h.mount(Host)
    const ref = `${file.id}:0`
    const row = rowOf(ref)!
    for (const time of row.querySelectorAll('time')) {
      expect(time.textContent).toBe('')
      expect(time.getAttribute('datetime')).toBe('2026-11-20')
    }
    expect(row.querySelectorAll('time').length).toBeGreaterThan(0)
    expect(boxOf(ref)!.getAttribute('aria-label')).not.toMatch(/\d{1,2}:\d{2}/)
  })

  it('an incomplete line shows no category and waits', async () => {
    const m = await h.month()
    await h.mount(Host)
    const nahkauf = rowOf(m.refs.nahkauf)!
    expect(groupEl('waits')!.contains(nahkauf)).toBe(true)
    // No chip: it has no category yet.
    expect(nahkauf.querySelector('[data-tag-chip]')).toBeNull()
    expect(nahkauf.querySelector('[data-title]')!.textContent).toBe('nahkauf')
    // Its title is the bank's text: the note does not say it again.
    expect(nahkauf.querySelector('[data-bank]')!.textContent).toBe(
      formatShortDate('2026-11-05', TODAY),
    )
    expect(nahkauf.textContent).toContain('No category yet')
    // It goes in only once given a category: no default (STAGE-08.19).
    expect(nahkauf.querySelector('[data-default]')).toBeNull()
    expect(boxOf(m.refs.nahkauf)!.checked).toBe(false)
  })

  it('no part of a row but the row and its box is clickable', async () => {
    const m = await h.month()
    const w = await h.mount(Host)
    for (const row of document.querySelectorAll('[data-review-line]')) {
      const buttons = [...row.querySelectorAll('button')]
      const own = buttons.filter((b) => !b.hasAttribute('data-row-button'))
      const waits = groupEl('waits')!.contains(row)
      // Decide is the one Button a waiting row carries; no other row of the month has one besides
      // its own (no line adds to a transfer of Pavel's, which carries Decide too: see below).
      expect(own.map((b) => b.textContent!.trim())).toEqual(waits ? ['Decide'] : [])
      expect(row.querySelectorAll('[data-tag-chip] button, button [data-tag-chip]')).toHaveLength(0)
    }
    // A click on the row opens it; a click on its box does not.
    h.tick()
    ;(rowOf(m.refs.lidl)!.querySelector('[data-title]') as HTMLElement).click()
    await clickBox(m.refs.yerevan)
    expect(w.emitted('open')).toEqual([[m.refs.lidl]])
    // A dropped row opens nothing.
    h.tick()
    buttonIn(groupEl('dropped')!, 'Unfold')!.click()
    await settle()
    h.tick()
    ;(rowOf(m.refs.reverted)!.querySelector('[data-transaction-item]') as HTMLElement).click()
    expect(w.emitted('open')).toHaveLength(1)
  })

  it('a click ticks one box, Shift + click the range', async () => {
    const m = await monthUnticked()
    await h.mount(Host)
    await clickBox(m.refs.nahkauf)
    expect(ticked(m.refs.nahkauf)).toBe(true)
    await clickBox(m.refs.lidl, true)
    // Waits, then New: nahkauf, Uber (locked), Lidl far, RevPayment (locked), Lidl.
    expect(ticked(m.refs.lidlFar)).toBe(true)
    expect(ticked(m.refs.lidl)).toBe(true)
    expect(ticked(m.refs.uber)).toBe(false)
    expect(ticked(m.refs.revPayment)).toBe(false)
    expect(ticked(m.refs.yerevan)).toBe(false)
    // Shift + click back up unticks the range.
    await clickBox(m.refs.lidlFar)
    expect(ticked(m.refs.lidlFar)).toBe(false)
    await clickBox(m.refs.nahkauf, true)
    expect(ticked(m.refs.nahkauf)).toBe(false)
    expect(ticked(m.refs.lidl)).toBe(true)
  })

  it('a Shift range skips lines that are not shown', async () => {
    const m = await monthUnticked()
    await h.mount(Host)
    h.tick()
    buttonIn(groupEl('new')!, 'Fold')!.click()
    await settle()
    await clickBox(m.refs.nahkauf)
    await clickBox(m.refs.pocketOut, true)
    expect(ticked(m.refs.nahkauf)).toBe(true)
    expect(ticked(m.refs.lidlFar)).toBe(true)
    expect(ticked(m.refs.pocketOut)).toBe(true)
    // New is folded: its lines are not in the range.
    expect(ticked(m.refs.lidl)).toBe(false)
    expect(ticked(m.refs.yerevan)).toBe(false)
  })

  it('a group box ticks incomplete lines and leaves locked ones', async () => {
    const m = await monthUnticked()
    await h.mount(Host)
    h.tick()
    groupEl('waits')!.querySelector<HTMLInputElement>('[data-group-box] input')!.click()
    await settle()
    expect(ticked(m.refs.nahkauf)).toBe(true)
    expect(ticked(m.refs.lidlFar)).toBe(true)
    // Uber (two rows fit, none the default) and RevPayment (no pocket) are locked.
    expect(ticked(m.refs.uber)).toBe(false)
    expect(ticked(m.refs.revPayment)).toBe(false)
    expect(boxOf(m.refs.uber)!.disabled).toBe(true)
    expect(rowOf(m.refs.uber)!.querySelector('[data-line-box]')!.getAttribute('title')).toBe(
      'Pick one of the choices first',
    )
    // Again: everything it ticks is ticked, so it unticks them.
    h.tick()
    groupEl('waits')!.querySelector<HTMLInputElement>('[data-group-box] input')!.click()
    await settle()
    expect(ticked(m.refs.nahkauf)).toBe(false)
    expect(ticked(m.refs.lidlFar)).toBe(false)
  })

  it('long-press, then long-press another, selects the range on a phone', async () => {
    const m = await monthUnticked()
    const w = await h.mount(Host)
    const titleOf = (ref: string) => rowOf(ref)!.querySelector('[data-title]')!
    await press(titleOf(m.refs.nahkauf))
    expect(ticked(m.refs.nahkauf)).toBe(true)
    await press(titleOf(m.refs.lidl))
    expect(ticked(m.refs.lidlFar)).toBe(true)
    expect(ticked(m.refs.lidl)).toBe(true)
    expect(ticked(m.refs.uber)).toBe(false)
    expect(ticked(m.refs.yerevan)).toBe(false)
    // A long-press is not a tap: neither opened its row.
    expect(w.emitted('open')).toBeUndefined()
    // A short tap still opens the row.
    await press(titleOf(m.refs.yerevan), 10)
    expect(w.emitted('open')).toEqual([[m.refs.yerevan]])
  })

  it('a Shift range under a group filter runs over the lines of that group only', async () => {
    const m = await monthUnticked()
    await h.mount(Host)
    // A box clicked before the filter: its row is not shown under it, so it starts no range.
    await clickBox(m.refs.nahkauf)
    const option = [
      ...document.querySelectorAll<HTMLElement>('[aria-label="Show the lines of"] > *'),
    ].find((e) => e.textContent!.trim().startsWith('New'))!
    h.tick()
    option.click()
    await settle()
    const shown = [...document.querySelectorAll<HTMLElement>('[data-review-line]')].map(
      (e) => e.dataset.ref!,
    )
    expect(shown).toContain(m.refs.lidl)
    expect(shown).not.toContain(m.refs.lidlFar)
    expect(shown.length).toBeGreaterThanOrEqual(2)
    await clickBox(shown[shown.length - 1]!, true)
    // Only the clicked line: the earlier box is outside what is shown.
    expect(ticked(shown[shown.length - 1]!)).toBe(true)
    expect(ticked(shown[0]!)).toBe(false)
    // A range from the first shown line to the last takes the lines between, and none of Waits.
    await clickBox(shown[shown.length - 1]!)
    expect(ticked(shown[shown.length - 1]!)).toBe(false)
    await clickBox(shown[0]!)
    await clickBox(shown[shown.length - 1]!, true)
    for (const ref of shown) expect(ticked(ref)).toBe(true)
    expect(ticked(m.refs.lidlFar)).toBe(false)
  })

  it('a long-press that no click follows does not swallow the next tap', async () => {
    const m = await monthUnticked()
    await h.mount(Host)
    const el = rowOf(m.refs.nahkauf)!.querySelector('[data-title]')!
    const touch = (type: string) => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
      Object.defineProperties(e, { pointerId: { value: 3 }, pointerType: { value: 'touch' } })
      return e
    }
    h.tick()
    el.dispatchEvent(touch('pointerdown'))
    await new Promise((r) => setTimeout(r, 550))
    expect(ticked(m.refs.nahkauf)).toBe(true)
    // The finger lifts and the phone sends no click.
    el.dispatchEvent(touch('pointerup'))
    await new Promise((r) => setTimeout(r, 450))
    await clickBox(m.refs.lidl)
    expect(ticked(m.refs.lidl)).toBe(true)
  })

  it('the review comes back after a reload with its ticks and decisions', async () => {
    const m = await h.month()
    let w: VueWrapper = await h.mount(Host)
    await clickBox(m.refs.lidl)
    await clickBox(m.refs.nahkauf)
    h.tick()
    await h.store.decide(m.refs.uber, {
      kind: 'add',
      transaction_id: m.rows.uberLate.id,
      use_bank_amount: false,
    })
    w.unmount()
    // A reload: a new store reads the review from staging.
    h.store.$dispose()
    const again = useImportStore(h.pinia)
    await again.load()
    try {
      w = await h.mount(Host)
      expect(boxOf(m.refs.lidl)!.checked).toBe(false)
      expect(boxOf(m.refs.yerevan)!.checked).toBe(true)
      expect(boxOf(m.refs.nahkauf)!.checked).toBe(true)
      // Uber went to Adds to your row, ticked.
      expect(rowOf(m.refs.uber)).toBeNull()
      h.tick()
      buttonIn(groupEl('adds')!, 'Unfold')!.click()
      await settle()
      expect(groupEl('adds')!.contains(rowOf(m.refs.uber))).toBe(true)
      expect(boxOf(m.refs.uber)!.checked).toBe(true)
    } finally {
      w.unmount()
      again.$dispose()
    }
  })

  it('hides amounts in the rows and the bar', async () => {
    const m = await h.month()
    useLayoutStore().hideAmounts = true
    await h.mount(Page)
    h.tick()
    buttonIn(groupEl('adds')!, 'Unfold')!.click()
    await settle()
    expect(rowOf(m.refs.rewe)).not.toBeNull()
    const text = pageText()
    // Uber's reason and Rewe's name amounts of Pavel's rows; the rows and the header theirs.
    expect(rowOf(m.refs.uber)!.textContent).toContain('Two of your rows fit')
    for (const amount of ['7.90', '31.20', '12.34', '14.93', '200.00', '12.40', '970.01'])
      expect(text).not.toContain(amount)
    expect(text.match(/\S*\d+\.\d\d\S*/g)).toBeNull()
    for (const el of document.querySelectorAll('[title], [aria-label]')) {
      const said = `${el.getAttribute('title') ?? ''} ${el.getAttribute('aria-label') ?? ''}`
      expect(said).not.toMatch(/\d+\.\d\d/)
    }
  })

  it('hides the fee a reason names while amounts are hidden', async () => {
    await h.month()
    // Pavel typed the till price; the bank's line is Amount −14.78 with a Fee of 0.15: "the fee explains 0.15".
    await h.typed(-1478, '2026-11-21 18:30:00', h.ids.household)
    h.tick()
    const file = await h.drop(
      csv(cardPayment('Corner Shop', '2026-11-21 18:30:20', '-14.78', { Fee: '0.15' })),
      'fee.csv',
    )
    h.tick()
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    useLayoutStore().hideAmounts = true
    await h.mount(Page)
    h.tick()
    buttonIn(groupEl('adds')!, 'Unfold')!.click()
    await settle()
    const row = rowOf(`${file.id}:0`)!
    expect(row.querySelector('[data-why]')!.textContent).toContain('the fee explains')
    const text = pageText()
    for (const digits of ['0.15', '14.78', '14.93']) expect(text).not.toContain(digits)
    expect(text).not.toMatch(/\b0[.,]15\b/)
    for (const el of document.querySelectorAll('[title], [aria-label]')) {
      const said = `${el.getAttribute('title') ?? ''} ${el.getAttribute('aria-label') ?? ''}`
      expect(said).not.toMatch(/0[.,]15/)
    }
  })

  it('STAGE-03.11 Decide is a filled button on a locked line and outlined on any other waiting line', async () => {
    const m = await h.month()
    await h.mount(Host)
    const locked = buttonIn(rowOf(m.refs.revPayment)!, 'Decide')!
    expect(locked.classList.contains('p-button-outlined')).toBe(false)
    const open = buttonIn(rowOf(m.refs.lidlFar)!, 'Decide')!
    expect(open.classList.contains('p-button-outlined')).toBe(true)
  })

  it('Decide gets the focus back when the panel closes', async () => {
    const m = await h.month()
    const WaitPanel = defineComponent({
      props: { line: { type: Object, required: true } },
      emits: ['close'],
      setup(_, { emit }) {
        return () => vh('button', { 'data-stub-close': '', onClick: () => emit('close') }, 'Close')
      },
    })
    await h.mount(Host, { stubs: { WaitPanel } })
    const decide = buttonIn(rowOf(m.refs.lidlFar)!, 'Decide')!
    expect(decide.classList.contains('p-button-outlined')).toBe(true)
    h.tick()
    decide.click()
    await settle()
    expect(decide.getAttribute('aria-expanded')).toBe('true')
    const close = rowOf(m.refs.lidlFar)!.querySelector<HTMLButtonElement>('[data-stub-close]')!
    close.focus()
    h.tick()
    close.click()
    await settle()
    expect(rowOf(m.refs.lidlFar)!.querySelector('[data-stub-close]')).toBeNull()
    expect(document.activeElement).toBe(decide)
  })

  /** The Decide panel of nahkauf, stubbed: it decides the line into Pavel's Lidl row, then closes. */
  async function decideIntoAdds(unfoldAdds: boolean) {
    const m = await h.month()
    const WaitPanel = defineComponent({
      props: { line: { type: Object, required: true } },
      emits: ['close'],
      setup(props, { emit }) {
        return () =>
          vh(
            'button',
            {
              'data-stub-decide': '',
              onClick: async () => {
                await useImportStore().decide((props.line as { ref: string }).ref, {
                  kind: 'pick',
                  transaction_id: m.rows.lidl.id,
                })
                emit('close')
              },
            },
            'Pick',
          )
      },
    })
    await h.mount(Host, { stubs: { WaitPanel } })
    if (unfoldAdds) {
      h.tick()
      buttonIn(groupEl('adds')!, 'Unfold')!.click()
      await settle()
    }
    h.tick()
    buttonIn(rowOf(m.refs.nahkauf)!, 'Decide')!.click()
    await settle()
    const pick = rowOf(m.refs.nahkauf)!.querySelector<HTMLButtonElement>('[data-stub-decide]')!
    pick.focus()
    h.tick()
    pick.click()
    await vi.waitFor(() => expect(h.lineOf(m.refs.nahkauf).group).toBe('adds'))
    await settle()
    return m
  }

  it('a decision that moves the line to a folded group gives the focus to the list', async () => {
    const m = await decideIntoAdds(false)
    expect(rowOf(m.refs.nahkauf)).toBeNull()
    expect(document.activeElement).toBe(document.querySelector('[data-review-list]'))
  })

  it('a decision that moves the line to a group shown gives the focus to its row', async () => {
    const m = await decideIntoAdds(true)
    const row = rowOf(m.refs.nahkauf)!
    expect(row).not.toBeNull()
    expect(groupEl('adds')!.contains(row)).toBe(true)
    expect(row.contains(document.activeElement)).toBe(true)
  })

  it('a highlighted row shows both amounts', async () => {
    const m = await h.month()
    // nahkauf (−11.99) added to Pavel's Lidl row of −12.40: the bank's amount goes onto his row.
    h.tick()
    await h.store.decide(m.refs.nahkauf, { kind: 'pick', transaction_id: m.rows.lidl.id })
    expect(h.lineOf(m.refs.nahkauf).highlight).toBe(true)
    await h.mount(Host)
    h.tick()
    buttonIn(groupEl('adds')!, 'Unfold')!.click()
    await settle()
    const row = rowOf(m.refs.nahkauf)!
    expect(row.hasAttribute('data-highlighted')).toBe(true)
    // The marker bar hangs in the margin: the row's content stays aligned with the other rows.
    expect(row.classList.contains('-ml-3')).toBe(true)
    const both = row.querySelector('[data-highlight]')!.textContent!.replace(/\s+/g, ' ')
    expect(both).toMatch(/yours 12\.40\s?€/)
    expect(both).toMatch(/the bank's 11\.99\s?€/)
  })

  it('names the lines changed since you looked, refused, or given one row twice', async () => {
    const m = await h.month()
    h.store.changedSince = [m.refs.lidl]
    h.store.refused = [m.refs.yerevan]
    h.store.takenTwice = { transaction_id: m.rows.lidl.id, refs: [m.refs.lidlFar, m.refs.nahkauf] }
    await h.mount(Host)
    expect(rowOf(m.refs.lidl)!.querySelector('[data-mark]')!.textContent).toContain(
      'Changed since you looked',
    )
    expect(rowOf(m.refs.yerevan)!.querySelector('[data-mark]')!.textContent).toContain(
      'Not imported: your row was deleted while it was imported',
    )
    for (const ref of [m.refs.lidlFar, m.refs.nahkauf])
      expect(rowOf(ref)!.querySelector('[data-mark]')!.textContent).toContain(
        'Given the same row of yours as another line',
      )
    expect(rowOf(m.refs.pocketOut)!.querySelector('[data-mark]')).toBeNull()
  })

  it('words the marks by the tick: no "Tick it again" once the line is ticked', async () => {
    const m = await monthUnticked()
    h.store.changedSince = [m.refs.lidl]
    h.store.refused = [m.refs.yerevan]
    await h.mount(Host)
    const mark = (ref: string) => rowOf(ref)!.querySelector('[data-mark]')!.textContent
    expect(mark(m.refs.lidl)).toContain('Tick it again to import it as it is now')
    expect(mark(m.refs.yerevan)).toContain('Tick it again to import it as it is now')
    h.tick()
    await h.store.setTicked([m.refs.lidl, m.refs.yerevan], true)
    await settle()
    expect(mark(m.refs.lidl)).toContain('Changed since you looked')
    expect(mark(m.refs.yerevan)).toContain('your row was deleted')
    expect(mark(m.refs.lidl)).not.toContain('Tick it again')
    expect(mark(m.refs.yerevan)).not.toContain('Tick it again')
  })

  it('a combined row shows its lines and Split up undoes it', async () => {
    const m = await h.month()
    h.tick()
    await h.store.combine([m.refs.lidl, m.refs.yerevan])
    await h.mount(Host)
    const row = rowOf(m.refs.lidl)!
    expect(row.textContent).toContain('2 lines combined')
    expect(row.textContent).toContain('Lidl, Yerevan City')
    const split = buttonIn(row, 'Split up')!
    expect(split.classList.contains('p-button-outlined')).toBe(true)
    h.tick()
    split.click()
    await settle()
    expect(h.lineOf(m.refs.lidl).refs).toEqual([m.refs.lidl])
    expect(rowOf(m.refs.yerevan)).not.toBeNull()
  })

  it('names a seen line whose transaction was deleted', async () => {
    // October's lines were saved before; Lidl's transaction is deleted since, and the file
    // comes again in another export.
    await h.month()
    const lidl = (
      await h.db.exec<{ id: UUID }>(
        `SELECT transaction_id AS id FROM import_lines WHERE text_match LIKE '%lidl%' AND transaction_id IS NOT NULL ORDER BY line_at_utc LIMIT 1`,
      )
    )[0]!
    h.tick()
    await useTransactionsStore().remove(lidl.id)
    const again = await h.drop(
      csv(
        cardPayment('Lidl', '2026-10-05 17:20:00', '-9.99', { Balance: '990.01' }),
        cardPayment('Yerevan City', '2026-10-12 11:00:00', '-20.00', { Balance: '970.01' }),
        cardPayment('Bakery', '2026-10-20 08:00:00', '-2.40', { Balance: '967.61' }),
      ),
      'october-again.csv',
    )
    h.tick()
    if (again.parts.some((p) => p.answer === null))
      await h.store.answerPart(again.id, CURRENT_PART, { account_id: h.ids.revolut })
    const w = await h.mount(Host)
    h.tick()
    buttonIn(groupEl('seen')!, 'Unfold')!.click()
    await settle()
    const lidlAgain = rowOf(`${again.id}:0`)!
    expect(groupEl('seen')!.contains(lidlAgain)).toBe(true)
    expect(lidlAgain.textContent).toContain('its transaction was deleted')
    // It can be ticked to be imported again, but a seen row opens nothing.
    expect(boxOf(`${again.id}:0`)!.disabled).toBe(false)
    h.tick()
    ;(lidlAgain.querySelector('[data-transaction-item]') as HTMLElement).click()
    expect(w.emitted('open')).toBeUndefined()
  })
})

const EUR200 = { value: 20000, scale: 2, currency: 'EUR' }
/** Pavel's move of 200.00 from Revolut EUR into Rainy day, typed at the month's pocket pair's moment. */
const typeMove = () =>
  h.typed(-20000, '2026-11-06 09:00:00', h.ids.savings, {
    account_id__to: h.ids.rainy,
    amount__to: EUR200,
    categories: [{ category_id: h.ids.savings, amount__from: EUR200, amount__to: EUR200 }],
  })
/** The decision staging keeps for the line `ref`. */
const decisionOf = (ref: string) => h.store.staged.find((s) => s.ref === ref)?.choice?.decision

// Pavel, 2026-12-09, on a pair or a line naming the other account that adds to a transfer of his
// by default: "Fine, let's have both choices by default there." Decide is drawn on such a line
// too, and its panel offers "A new transfer, not my row" and "Two separate transactions".
describe('ReviewList: Decide where a transfer of Pavel’s fits by default', () => {
  /** The month's pocket pair, which adds to Pavel's typed move by default. */
  async function oneTypedMove() {
    const typed = await typeMove()
    const m = await h.month()
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({
      refs: [m.refs.pocketOut, m.refs.pocketIn],
      group: 'adds',
      proposal: { action: 'add', transaction_id: typed.id },
    })
    return { m, typed }
  }
  /** The Buttons a row carries of its own: not the Transactions row's, nor its open panel's. */
  const ownButtons = (row: Element) =>
    [...row.querySelectorAll('button')]
      .filter((b) => !b.hasAttribute('data-row-button') && !b.closest('[role="region"]'))
      .map((b) => b.textContent!.trim())
  /** The choices the row's open panel offers below its candidates. */
  const choicesIn = (row: Element) =>
    [...row.querySelectorAll('[role="region"] [data-choices] button')].map((b) =>
      b.textContent!.trim(),
    )
  async function unfold(group: string) {
    h.tick()
    buttonIn(groupEl(group)!, 'Unfold')!.click()
    await settle()
  }
  async function openDecide(ref: string) {
    const decide = buttonIn(rowOf(ref)!, 'Decide')
    expect(decide).toBeDefined()
    h.tick()
    decide!.click()
    await settle()
  }
  async function choose(ref: string, label: string) {
    const found = [...rowOf(ref)!.querySelectorAll<HTMLButtonElement>('[role="region"] button')]
    const b = found.find((x) => x.textContent?.trim() === label)
    if (b === undefined) throw new Error(`no "${label}" in the panel of ${ref}`)
    h.tick()
    b.click()
    await vi.waitFor(() => expect(decisionOf(ref)).toBeDefined())
    await settle()
    await h.store.settled()
  }

  it('a pair that adds to his transfer by default shows Decide; its panel offers both choices', async () => {
    const { m, typed } = await oneTypedMove()
    await h.mount(Host)
    await unfold('adds')
    const row = rowOf(m.refs.pocketOut)!
    expect(groupEl('adds')!.contains(row)).toBe(true)
    expect(ownButtons(row)).toEqual(['Decide'])
    expect(row.querySelector('[data-default]')!.textContent).toBe(
      "Default: adds the bank's data to your transfer at 09:00",
    )
    await openDecide(m.refs.pocketOut)
    expect(choicesIn(row)).toEqual(
      expect.arrayContaining(['A new transfer, not my row', 'Two separate transactions']),
    )
    // Picking one replaces the default add: a transfer of its own, his row no longer its target.
    await choose(m.refs.pocketOut, 'A new transfer, not my row')
    expect(decisionOf(m.refs.pocketOut)).toEqual({ kind: 'new_transfer' })
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({
      refs: [m.refs.pocketOut, m.refs.pocketIn],
      group: 'pair',
      ticked: true,
      proposal: { action: 'create' },
    })
    expect((h.lineOf(m.refs.pocketOut).proposal as { id: string }).id).not.toBe(typed.id)
  })

  it('"Two separate transactions" from that panel splits the pair into a line each', async () => {
    const { m } = await oneTypedMove()
    await h.mount(Host)
    await unfold('adds')
    await openDecide(m.refs.pocketOut)
    await choose(m.refs.pocketOut, 'Two separate transactions')
    expect(decisionOf(m.refs.pocketOut)).toEqual({ kind: 'separate' })
    for (const ref of [m.refs.pocketOut, m.refs.pocketIn])
      expect(h.lineOf(ref)).toMatchObject({ refs: [ref], proposal: { action: 'create' } })
  })

  it('a line naming the other account that adds to his transfer by default shows Decide too', async () => {
    await h.db.transaction((tx) =>
      held.importRules!.saveIn(
        tx,
        [
          {
            source: null,
            account_id: null,
            pattern: { type: 'identifier', identifier: '****5678' },
            outcome: { account_id: h.ids.joint },
          },
        ],
        '2026-11-01T00:00:00.000Z',
      ),
    )
    const amount = { value: 5000, scale: 2, currency: 'EUR' }
    const typed = await h.typed(-5000, '2026-11-12 09:00:00', h.ids.savings, {
      account_id__to: h.ids.joint,
      amount__to: amount,
      categories: [{ category_id: h.ids.savings, amount__from: amount, amount__to: amount }],
    })
    const file = await h.drop(
      csv(
        row({
          Type: 'Transfer',
          Description: 'Transfer to ****5678',
          'Started Date': '2026-11-12 09:00:00',
          'Completed Date': '2026-11-12 09:00:00',
          Amount: '-50.00',
        }),
      ),
      'to-joint.csv',
    )
    h.tick()
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    await h.store.load()
    const ref = `${file.id}:0`
    // A single line that adds to a transfer of his is shown under Transfer pairs.
    expect(h.lineOf(ref)).toMatchObject({
      refs: [ref],
      group: 'pair',
      proposal: { action: 'add', transaction_id: typed.id },
    })
    await h.mount(Host)
    expect(ownButtons(rowOf(ref)!)).toEqual(['Decide'])
    await openDecide(ref)
    expect(choicesIn(rowOf(ref)!)).toEqual(
      expect.arrayContaining(['A new transfer, not my row', 'Two separate transactions']),
    )
    await choose(ref, 'Two separate transactions')
    expect(h.lineOf(ref)).toMatchObject({ refs: [ref], proposal: { action: 'create' } })
    const input = (h.lineOf(ref).proposal as { input: { account_id__to: string | null } }).input
    expect(input.account_id__to).toBeNull()
  })

  it('no Decide on a pair no transfer of his fits, nor on an add to a row that is no transfer', async () => {
    const m = await h.month()
    await h.mount(Host)
    await unfold('adds')
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({ group: 'pair', candidates: [] })
    expect(ownButtons(rowOf(m.refs.pocketOut)!)).toEqual([])
    expect(h.lineOf(m.refs.rewe)).toMatchObject({ group: 'adds', proposal: { action: 'add' } })
    expect(ownButtons(rowOf(m.refs.rewe)!)).toEqual([])
  })
})

// Pavel, 2026-12-09, on a pair with a kept edit split by "Two separate transactions" (engine call
// 452): "Yeah, just a warning for now." The edit, made for the transfer, is used by neither leg.
describe('ReviewList: a split that leaves a kept edit unused says so', () => {
  const SPLIT_WARNING = 'Your kept edit is not used: it was made for the transfer.'
  const marksOf = (ref: string) =>
    [...rowOf(ref)!.querySelectorAll('[data-mark]')].map((e) => e.textContent!.trim())

  it('on the pair’s first line once split, not on its other leg', async () => {
    const m = await h.month()
    // Kept for the pair while it was a transfer of its own; Pavel's typed move comes after.
    const edit = h.editOf(h.lineOf(m.refs.pocketOut), h.ids.savings, {
      description__user: 'Rent share',
    })
    h.tick()
    await h.store.keep(m.refs.pocketOut, edit, { always: false })
    await typeMove()
    await h.store.load()
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({ group: 'waits', reason: 'edit_and_row' })
    h.tick()
    await h.store.decide(m.refs.pocketOut, { kind: 'separate' })
    await h.mount(Host)
    expect(marksOf(m.refs.pocketOut)).toEqual([SPLIT_WARNING])
    expect(marksOf(m.refs.pocketIn)).toEqual([])
  })

  it('says nothing when the pair split had no kept edit', async () => {
    await typeMove()
    const m = await h.month()
    h.tick()
    await h.store.decide(m.refs.pocketOut, { kind: 'separate' })
    await h.mount(Host)
    expect(h.lineOf(m.refs.pocketOut).refs).toEqual([m.refs.pocketOut])
    expect(marksOf(m.refs.pocketOut)).toEqual([])
    expect(marksOf(m.refs.pocketIn)).toEqual([])
  })
})
