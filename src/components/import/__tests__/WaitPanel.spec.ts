import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { DERIVED_CLASS } from '@/components/derived'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { settle } from '@/components/tags/__tests__/dom'
import { moneyAmount } from '@/db/MoneyAmount'
import { formatMoney } from '@/format/currency'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { fakePdfjs, page, row as pdfRow } from '@/import/__tests__/runFixtures'
import { RowTakenTwiceError } from '@/import/commitPlan'
import { compareRuns, type PdfjsLike } from '@/import/pdfText'
import type { Decision, TextRun } from '@/import/types'
import { DecisionRefusedError } from '@/stores/importReview'
import { useLayoutStore } from '@/stores/layout'
import WaitPanel from '../WaitPanel.vue'
import {
  cardPayment,
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// A PDF is read by a fake pdf.js holding a made-up statement page.
const mocks = vi.hoisted(() => ({ pdfjs: null as PdfjsLike | null }))
vi.mock('@/import/pdfText', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/import/pdfText')>()
  return {
    ...actual,
    loadPdfjs: async () => {
      if (mocks.pdfjs === null) throw new Error('no pdf.js in this test')
      return mocks.pdfjs
    },
  }
})

let h: ImportHarness
beforeEach(async () => {
  mocks.pdfjs = null
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

/** An amount as MoneyText shows it. */
const money = (cents: number, currency = 'EUR') => formatMoney(moneyAmount(cents, 2, currency))
const text = (el: { text(): string }) => el.text().replace(/\s+/g, ' ').trim()

/** The panel of the review line holding `ref`, mounted as the row under it mounts it. */
const panel = (ref: string) => h.mount(WaitPanel, { props: { line: h.lineOf(ref) } })

/** The Buttons inside `el`, by their text, in order. */
const labels = (el: VueWrapper | DOMWrapper<Element>) => el.findAll('button').map((b) => text(b))
function buttonIn(el: VueWrapper | DOMWrapper<Element>, label: string) {
  const found = el.findAll('button').find((b) => text(b) === label)
  if (!found) throw new Error(`no button "${label}" in ${labels(el).join(' | ')}`)
  return found
}
async function click(el: VueWrapper | DOMWrapper<Element>, label: string) {
  await buttonIn(el, label).trigger('click')
  await settle()
  // The review a decision asks for later (STAGE-20.2) is built once it settles.
  await h.store.settled()
}
/** What an element says: its text, and every title and accessible name inside it. */
const sayings = (el: Element) =>
  [
    el.textContent ?? '',
    ...[...el.querySelectorAll('[title], [aria-label]')].flatMap((e) => [
      e.getAttribute('title') ?? '',
      e.getAttribute('aria-label') ?? '',
    ]),
  ].join(' ')
const outlined = (b: DOMWrapper<Element>) => b.classes().includes('p-button-outlined')

/** Pavel's decision on the staged line `ref`, as staging keeps it. */
const decisionOf = (ref: string): Decision | undefined =>
  h.store.staged.find((l) => l.ref === ref)?.choice?.decision
const choiceOf = (ref: string) => h.store.staged.find((l) => l.ref === ref)?.choice ?? null

/** A one-line CSV dropped and its Current part answered with Revolut EUR; the line's ref. */
async function dropOne(line: string, name: string, account = h.ids.revolut): Promise<string> {
  const file = await h.drop(csv(line), name)
  h.tick()
  await h.store.answerPart(file.id, CURRENT_PART, { account_id: account })
  return `${file.id}:0`
}

describe('WaitPanel', () => {
  it('names the line on "Pick one of my rows…", not one row', async () => {
    const m = await h.month()
    const w = await panel(m.refs.uber)
    const pick = buttonIn(w.find('[data-choices]'), 'Pick one of my rows…')
    expect(pick.attributes('aria-label')).toBe('Pick one of my rows…: Uber, 7 Nov')
  })

  it('TZ-11.4 draws the zone city as derived, naming where the zone comes from', async () => {
    const m = await h.month()
    const w = await panel(m.refs.uber)
    const zone = w.find('[data-statement] [title]')
    expect(zone.text()).toBe('(Berlin time)')
    expect(zone.classes()).toContain(DERIVED_CLASS)
    // The harness's file gave no zone of its own: the app's default stands in.
    expect(h.store.files[0]!.zone_source).toBe('default')
    expect(zone.attributes('title')).toBe("Your home time zone, from Settings: the file names none")
    // A zone Pavel picked is his own word: not drawn derived.
    await h.store.setZone(h.store.files[0]!.id, 'Europe/Berlin')
    await settle()
    const typed = w.find('[data-statement] [title]')
    expect(h.store.files[0]!.zone_source).toBe('typed')
    expect(typed.attributes('title')).toBe('The time zone you chose for this file')
    expect(typed.classes()).not.toContain(DERIVED_CLASS)
  })

  it('TZ-11.4 names why it waits and the statement’s line', async () => {
    const m = await h.month()
    const w = await panel(m.refs.uber)
    expect(w.attributes('role')).toBe('region')
    expect(w.attributes('aria-label')).toBe('Decide: Uber, 7 Nov')
    const all = text(w)
    expect(text(w.find('[data-why]'))).toBe(
      `Why it waits: Two of your rows fit: ${money(-790)} at 18:30 and ${money(-790)} at 18:31.`,
    )
    expect(text(w.find('[data-statement]'))).toBe(
      `From the statement: Card Payment · "Uber" · started 7 Nov 18:30:20 (Berlin time) · completed 8 Nov 18:30:20 · ${money(-790)} · fee ${money(0)}`,
    )
    // Two rows fit and none is the default: the line waits for a choice.
    expect(text(w.find('[data-default]'))).toBe('No default: it stays here until you choose.')
    // Each candidate is the Transactions row, with where its time came from and its gap.
    const candidates = w.findAll('[data-candidate]')
    expect(candidates.map((c) => c.attributes('data-candidate'))).toEqual([
      m.rows.uberEarly.id,
      m.rows.uberLate.id,
    ])
    expect(candidates.map((c) => c.find('[data-transaction-item]').exists())).toEqual([true, true])
    // Each names its account and its category, as the Transactions page does.
    for (const c of candidates) {
      expect(text(c.find('[data-transaction-item]'))).toContain('Revolut EUR')
      expect(text(c.find('[data-transaction-item]'))).toContain('Household')
    }
    expect(candidates.map((c) => text(c.find('[data-gap]')))).toEqual([
      "typed by you · 20 s from the bank's time",
      "typed by you · 45 s from the bank's time",
    ])
    expect(candidates.map((c) => labels(c))).toEqual([['Add to this row'], ['Add to this row']])
    // The other choices, in the review's order, and what Ignore does.
    expect(labels(w.find('[data-choices]'))).toEqual([
      'Two separate transactions',
      'Pick one of my rows…',
      'Ignore',
    ])
    expect(all).toContain(
      'Ignore is remembered: a later statement with this line will not offer it again.',
    )
    // Pavel's words only.
    for (const word of ['Join', 'Skip', 'Import as new', 'If ticked'])
      expect(all).not.toContain(word)
  })

  it('adds to the row picked', async () => {
    const m = await h.month()
    const w = await panel(m.refs.uber)
    const late = w.find(`[data-candidate="${m.rows.uberLate.id}"]`)
    await click(late, 'Add to this row')
    expect(decisionOf(m.refs.uber)).toEqual({
      kind: 'add',
      transaction_id: m.rows.uberLate.id,
      use_bank_amount: false,
    })
    expect(h.lineOf(m.refs.uber)).toMatchObject({
      group: 'adds',
      ticked: true,
      proposal: { action: 'add', transaction_id: m.rows.uberLate.id },
    })
    expect(w.emitted('close')).toHaveLength(1)
  })

  it("uses the bank's amount when asked", async () => {
    // A till an hour off, and Pavel's amount a cent from the bank's.
    const typed = await h.typed(-2001, '2026-11-12 17:15:00', h.ids.household)
    const ref = await dropOne(cardPayment('Kino', '2026-11-12 18:15:10', '-20.00'), 'kino.csv')
    expect(h.lineOf(ref)).toMatchObject({ group: 'waits', reason: 'hour_off' })
    const w = await panel(ref)
    expect(labels(w.find('[data-choices]'))).toEqual([
      "Use the bank's amount",
      'Two separate transactions',
      'Pick one of my rows…',
      'Ignore',
    ])
    await click(w.find('[data-choices]'), "Use the bank's amount")
    expect(decisionOf(ref)).toEqual({
      kind: 'add',
      transaction_id: typed.id,
      use_bank_amount: true,
    })
    expect(h.lineOf(ref)).toMatchObject({ group: 'adds', ticked: true })
    expect(h.lineOf(ref).preview?.amount__from).toEqual(moneyAmount(2000, 2, 'EUR'))
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('keeps two separate transactions', async () => {
    const m = await h.month()
    const w = await panel(m.refs.lidlFar)
    expect(text(w.find('[data-default]'))).toBe('Default: two separate transactions')
    await click(w.find('[data-choices]'), 'Two separate transactions')
    expect(decisionOf(m.refs.lidlFar)).toEqual({ kind: 'separate' })
    expect(h.lineOf(m.refs.lidlFar)).toMatchObject({ group: 'new', ticked: true })
    expect(w.emitted('close')).toHaveLength(1)
  })

  /** Pavel's two typed moves into Rainy day that the month's pocket pair both fits: it waits. */
  async function twoTypedMoves() {
    const amount = moneyAmount(20000, 2, 'EUR')
    const move = () =>
      h.typed(-20000, '2026-11-06 09:00:00', h.ids.savings, {
        account_id__to: h.ids.rainy,
        amount__to: amount,
        categories: [{ category_id: h.ids.savings, amount__from: amount, amount__to: amount }],
      })
    const rows = [await move(), await move()]
    const m = await h.month()
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({
      refs: [m.refs.pocketOut, m.refs.pocketIn],
      group: 'waits',
      reason: 'ambiguous',
    })
    return { m, rows }
  }

  it('a pair his transfers fit offers a new transfer beside two separate transactions (call 343)', async () => {
    const { m, rows } = await twoTypedMoves()
    const w = await panel(m.refs.pocketOut)
    const choices = labels(w.find('[data-choices]'))
    expect(choices).toContain('A new transfer, not my row')
    expect(choices).toContain('Two separate transactions')
    expect(
      buttonIn(w.find('[data-choices]'), 'A new transfer, not my row').attributes('aria-label'),
    ).toMatch(/^A new transfer, not my row: \S/)
    await click(w.find('[data-choices]'), 'A new transfer, not my row')
    expect(decisionOf(m.refs.pocketOut)).toEqual({ kind: 'new_transfer' })
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({
      refs: [m.refs.pocketOut, m.refs.pocketIn],
      group: 'pair',
      ticked: true,
      proposal: { action: 'create' },
    })
    expect(rows.map((r) => r.id)).not.toContain(
      (h.lineOf(m.refs.pocketOut).proposal as { id: string }).id,
    )
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('"Two separate transactions" on a pair his transfers fit makes an expense and an income (call 343)', async () => {
    const { m } = await twoTypedMoves()
    const w = await panel(m.refs.pocketOut)
    await click(w.find('[data-choices]'), 'Two separate transactions')
    expect(decisionOf(m.refs.pocketOut)).toEqual({ kind: 'separate' })
    const [out, into] = [h.lineOf(m.refs.pocketOut), h.lineOf(m.refs.pocketIn)]
    expect(out).toMatchObject({ refs: [m.refs.pocketOut], ticked: true })
    expect(into).toMatchObject({ refs: [m.refs.pocketIn], ticked: true })
    const between = [out, into].map((l) => {
      const input = (l.proposal as { input: { account_id__from: string; account_id__to: string } })
        .input
      return [input.account_id__from, input.account_id__to]
    })
    expect(between).toEqual([
      [h.ids.revolut, null],
      [null, h.ids.rainy],
    ])
  })

  /** Pavel's move of 200.00 into Rainy day, typed at the month's pocket pair's moment. */
  const typeMove = () => {
    const amount = moneyAmount(20000, 2, 'EUR')
    return h.typed(-20000, '2026-11-06 09:00:00', h.ids.savings, {
      account_id__to: h.ids.rainy,
      amount__to: amount,
      categories: [{ category_id: h.ids.savings, amount__from: amount, amount__to: amount }],
    })
  }

  it('a pair that adds to his transfer by default offers both choices too (Pavel, 2026-12-09)', async () => {
    const typed = await typeMove()
    const m = await h.month()
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({
      group: 'adds',
      proposal: { action: 'add', transaction_id: typed.id },
    })
    const w = await panel(m.refs.pocketOut)
    expect(text(w.find('[data-default]'))).toBe(
      "Default: adds the bank's data to your transfer at 09:00",
    )
    expect(labels(w.find('[data-choices]'))).toEqual(
      expect.arrayContaining(['A new transfer, not my row', 'Two separate transactions']),
    )
    expect(w.find('[data-split-warning]').exists()).toBe(false)
    await click(w.find('[data-choices]'), 'A new transfer, not my row')
    expect(decisionOf(m.refs.pocketOut)).toEqual({ kind: 'new_transfer' })
    expect(h.lineOf(m.refs.pocketOut)).toMatchObject({
      group: 'pair',
      proposal: { action: 'create' },
    })
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('a pair with a kept edit says that two separate transactions leave the edit unused (call 452)', async () => {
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
    const w = await panel(m.refs.pocketOut)
    expect(labels(w.find('[data-choices]'))).toContain('Two separate transactions')
    expect(text(w.find('[data-split-warning]'))).toBe(
      'With two separate transactions, your kept edit is not used: it was made for the transfer.',
    )
  })

  it('a pair with no kept edit says nothing of an edit beside two separate transactions', async () => {
    const { m } = await twoTypedMoves()
    const w = await panel(m.refs.pocketOut)
    expect(labels(w.find('[data-choices]'))).toContain('Two separate transactions')
    expect(w.find('[data-split-warning]').exists()).toBe(false)
  })

  it('ignores', async () => {
    const m = await h.month()
    const w = await panel(m.refs.uber)
    await click(w.find('[data-choices]'), 'Ignore')
    expect(decisionOf(m.refs.uber)).toEqual({ kind: 'ignore' })
    expect(h.lineOf(m.refs.uber)).toMatchObject({
      group: 'seen',
      why: 'Ignored by you.',
      ticked: true,
    })
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('picks a pocket and unlocks the box', async () => {
    const m = await h.month()
    expect(h.lineOf(m.refs.revPayment)).toMatchObject({ reason: 'no_pocket', locked: true })
    const w = await panel(m.refs.revPayment)
    expect(text(w.find('[data-why]'))).toBe('Why it waits: Names no pocket: Rainy day?')
    expect(text(w.find('[data-pockets] [data-ask]'))).toBe('Which pocket?')
    expect(labels(w.find('[data-pockets]'))).toEqual(['Rainy day'])
    expect(text(w.find('[data-accounts] [data-ask]'))).toBe('Or another account:')
    expect(labels(w.find('[data-accounts]'))).toEqual([
      'Revolut EUR',
      'Holiday',
      'Joint EUR',
      'Cash EUR',
    ])
    // Its file answered a pocket, so it can be ignored.
    expect(labels(w.find('[data-choices]'))).toEqual(['Ignore'])
    expect(buttonIn(w.find('[data-pockets]'), 'Rainy day').attributes('aria-label')).toBe(
      'Put RevPayment supporting withdrawal in Rainy day',
    )
    await click(w.find('[data-pockets]'), 'Rainy day')
    // The account goes beside the decision, never as one.
    expect(choiceOf(m.refs.revPayment)).toMatchObject({ account_id: h.ids.rainy })
    expect(decisionOf(m.refs.revPayment)).toBeUndefined()
    expect(h.lineOf(m.refs.revPayment).locked).toBe(false)
    expect(w.emitted('close')).toHaveLength(1)

    // Opened again, it names the account given and takes it back.
    const again = await panel(m.refs.revPayment)
    expect(text(again.find('[data-account-given] [data-ask]'))).toBe('In Rainy day, as you chose.')
    await click(again.find('[data-account-given]'), 'Choose another account')
    expect(choiceOf(m.refs.revPayment)?.account_id).toBeUndefined()
    expect(h.lineOf(m.refs.revPayment)).toMatchObject({ reason: 'no_pocket', locked: true })
    // The panel stays open, asking again.
    expect(again.emitted('close')).toBeUndefined()
    expect(labels(again.find('[data-pockets]'))).toEqual(['Rainy day'])
  })

  it('TZ-01.4 TZ-11.7 puts the preselected choice first for a till an hour off', async () => {
    const typed = await h.typed(-2000, '2026-11-12 17:15:00', h.ids.household)
    const ref = await dropOne(cardPayment('Kino', '2026-11-12 18:15:10', '-20.00'), 'kino.csv')
    expect(h.lineOf(ref)).toMatchObject({
      reason: 'hour_off',
      preselected: { kind: 'add', transaction_id: typed.id },
    })
    const w = await panel(ref)
    expect(text(w.find('[data-default]'))).toBe(
      "Default: adds the bank's data to your row at 17:15",
    )
    expect(text(w.find('[data-gap]'))).toBe('typed by you · exactly one hour off')
    const buttons = w.findAll('[data-candidate] button, [data-choices] button')
    expect(text(buttons[0]!)).toBe('Add to this row')
    expect(outlined(buttons[0]!)).toBe(false)
    expect(buttons.slice(1).every(outlined)).toBe(true)
  })

  it('a preselected choice of its own goes first among the choices', async () => {
    const m = await h.month()
    const w = await panel(m.refs.lidlFar)
    const choices = w.findAll('[data-choices] button')
    expect(choices.map(text)).toEqual([
      'Two separate transactions',
      'Pick one of my rows…',
      'Ignore',
    ])
    expect(choices.map(outlined)).toEqual([false, true, true])
    expect(outlined(buttonIn(w.find('[data-candidate]'), 'Add to this row'))).toBe(true)
  })

  it('a completion of a row Pavel edited puts Update it first, and Keep mine keeps his', async () => {
    const uber = (over: Record<string, string>) =>
      cardPayment('Uber', '2026-11-07 18:30:20', '-7.90', over)
    const pending = await dropOne(
      uber({ State: 'PENDING', 'Completed Date': '', Balance: '' }),
      'pending.csv',
    )
    h.tick()
    await h.store.saveNow(pending, h.editOf(h.lineOf(pending), h.ids.household), {
      always: false,
    })
    // Pavel changes the amount of the pending row, then the completed line comes.
    const row = (await held.transactions!.list()).find((t) => t.description__auto !== null)!
    const amount = moneyAmount(850, 2, 'EUR')
    h.tick()
    await held.transactions!.update(row.id, {
      amount__from: amount,
      amount__to: amount,
      categories: [{ category_id: h.ids.household, amount__from: amount, amount__to: amount }],
    })
    const done = await dropOne(uber({ Balance: '100.00' }), 'done.csv')
    expect(h.lineOf(done)).toMatchObject({
      reason: 'pending_edited',
      preselected: { kind: 'update_pending', overwrite: true },
    })
    const w = await panel(done)
    const choices = w.findAll('[data-choices] button')
    // The review offers Update it last; preselected, it goes first. The one row of the account is
    // the pending row itself, so there is no row to pick.
    expect(choices.map(text)).toEqual([
      'Update it',
      'Two separate transactions',
      'Ignore',
      'Keep mine',
    ])
    expect(choices.map(outlined)).toEqual([false, true, true, true])
    await click(w.find('[data-choices]'), 'Keep mine')
    expect(decisionOf(done)).toEqual({ kind: 'update_pending', overwrite: false })
    expect(h.lineOf(done)).toMatchObject({ group: 'completes', ticked: true })
  })

  it('a reverted pending line offers Delete it first, and Keep it ignores it', async () => {
    const uber = (over: Record<string, string>) =>
      cardPayment('Uber', '2026-11-07 18:30:20', '-7.90', {
        'Completed Date': '',
        Balance: '',
        ...over,
      })
    const pending = await dropOne(uber({ State: 'PENDING' }), 'pending.csv')
    h.tick()
    await h.store.saveNow(pending, h.editOf(h.lineOf(pending), h.ids.household), {
      always: false,
    })
    const reverted = await dropOne(uber({ State: 'REVERTED' }), 'reverted.csv')
    expect(h.lineOf(reverted)).toMatchObject({
      reason: 'pending_reverted',
      preselected: { kind: 'delete_pending' },
    })
    const w = await panel(reverted)
    expect(text(w.find('[data-default]'))).toBe('Default: deletes your pending row')
    expect(text(w.find('[data-gap]'))).toBe(
      'time from a bank statement · pending at an earlier import',
    )
    const choices = w.findAll('[data-choices] button')
    expect(choices.map(text)).toEqual(['Delete it', 'Keep it'])
    expect(choices.map(outlined)).toEqual([false, true])
    expect(text(w)).toContain(
      'Keep it is remembered: your pending row stays, and a later statement with this line will not offer it again.',
    )
    expect(text(w)).not.toContain('Ignore')
    await click(w.find('[data-choices]'), 'Keep it')
    expect(decisionOf(reverted)).toEqual({ kind: 'ignore' })
    expect(h.lineOf(reverted)).toMatchObject({
      group: 'seen',
      why: 'Ignored by you: your pending row stays.',
      ticked: true,
    })
  })

  it('makes a lone first leg one transfer', async () => {
    // The money left Revolut EUR alone, saved as an expense; Joint's line is its other side.
    const out = await dropOne(
      row({
        Type: 'Transfer',
        Description: 'To Pavel Joint',
        'Started Date': '2026-11-12 09:00:00',
        'Completed Date': '2026-11-12 09:00:00',
        Amount: '-50.00',
        Balance: '100.00',
      }),
      'revolut.csv',
    )
    h.tick()
    await h.store.saveNow(out, h.editOf(h.lineOf(out), h.ids.household), {
      always: false,
    })
    const into = await dropOne(
      row({
        Type: 'Transfer',
        Description: 'From Pavel',
        'Started Date': '2026-11-12 09:00:00',
        'Completed Date': '2026-11-12 09:00:00',
        Amount: '50.00',
        Balance: '50.00',
      }),
      'joint.csv',
      h.ids.joint,
    )
    const line = h.lineOf(into)
    expect(line).toMatchObject({ group: 'waits', reason: 'lone_leg' })
    const expense = line.candidates[0]!.transaction
    const w = await panel(into)
    const leg = w.find(`[data-candidate="${expense.id}"]`)
    const link = buttonIn(leg, 'Same money: make it one transfer')
    expect(outlined(link)).toBe(false)
    await link.trigger('click')
    await settle()
    expect(decisionOf(into)).toEqual({ kind: 'link_transfer', transaction_id: expense.id })
    expect(h.lineOf(into)).toMatchObject({ group: 'pair', ticked: true })
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('Pick one of my rows shows the correction before it is chosen', async () => {
    // Pavel's row three hours and 1.7 % from the bank's line: no automatic window reaches it.
    const typed = await h.typed(-1830, '2026-11-20 15:30:00', h.ids.household)
    const ref = await dropOne(
      cardPayment('Ararat Market', '2026-11-20 18:31:05', '-18.62'),
      'ararat.csv',
    )
    expect(h.lineOf(ref).candidates).toEqual([])
    const w = await panel(ref)
    await click(w.find('[data-choices]'), 'Pick one of my rows…')
    const dialog = document.querySelector('[role=dialog]')!
    const listed = [...dialog.querySelectorAll('[data-pick-row]')]
    expect(listed.map((r) => r.getAttribute('data-pick-row'))).toEqual([typed.id])
    expect(listed[0]!.querySelector('[data-gap]')!.textContent!.trim()).toBe(
      "3 h from the bank's time, 1.7 % in euros",
    )
    ;(listed[0]!.querySelector('[data-row-button]') as HTMLButtonElement).click()
    await settle()
    expect(dialog.querySelector('[data-change]')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
      `${money(-1830)} → ${money(-1862)}, 15:30 → 18:31`,
    )
    const use = [...dialog.querySelectorAll('button')].find(
      (b) => b.textContent!.trim() === 'Use this row',
    )!
    use.click()
    await settle()
    expect(decisionOf(ref)).toEqual({ kind: 'pick', transaction_id: typed.id })
    const after = h.lineOf(ref)
    expect(after).toMatchObject({ group: 'adds', ticked: true })
    // What the picker showed is what the row becomes.
    expect(after.preview?.amount__from).toEqual(moneyAmount(1862, 2, 'EUR'))
    expect(after.preview?.transaction_at.local.slice(11, 16)).toBe('18:31')
    expect(document.querySelector('[role=dialog]')).toBeNull()
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('the panel keeps the focus when the picker closes, and Escape in the picker closes only the picker', async () => {
    await h.typed(-1830, '2026-11-20 15:30:00', h.ids.household)
    const ref = await dropOne(
      cardPayment('Ararat Market', '2026-11-20 18:31:05', '-18.62'),
      'ararat.csv',
    )
    // Real transitions: a Dialog listens for Escape once it has entered.
    const w = await h.mount(WaitPanel, {
      props: { line: h.lineOf(ref) },
      stubs: { transition: false },
    })
    await click(w.find('[data-choices]'), 'Pick one of my rows…')
    const dialog = document.querySelector('[role=dialog]')!
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }),
    )
    await settle()
    await new Promise((r) => setTimeout(r, 10))
    expect(document.querySelector('[role=dialog]')).toBeNull()
    expect(w.emitted('close')).toBeUndefined()
    expect(w.element.contains(document.activeElement)).toBe(true)
    // Opened again and cancelled: the focus comes back to the panel too.
    await click(w.find('[data-choices]'), 'Pick one of my rows…')
    ;[...document.querySelector('[role=dialog]')!.querySelectorAll('button')]
      .find((b) => b.textContent!.trim() === 'Cancel')!
      .click()
    await settle()
    await new Promise((r) => setTimeout(r, 10))
    expect(document.querySelector('[role=dialog]')).toBeNull()
    expect(w.element.contains(document.activeElement)).toBe(true)
    await w.trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('closes on Escape and on Close', async () => {
    const m = await h.month()
    const w = await panel(m.refs.uber)
    // It takes the focus, so Escape reaches it.
    expect(w.element.contains(document.activeElement)).toBe(true)
    await w.trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(1)
    const close = buttonIn(w, 'Close')
    expect(close.attributes('aria-label')).toBe('Close the choices for Uber, 7 Nov')
    await close.trigger('click')
    expect(w.emitted('close')).toHaveLength(2)
    // Nothing was decided.
    expect(decisionOf(m.refs.uber)).toBeUndefined()
  })

  it('hides amounts', async () => {
    const m = await h.month()
    await useLayoutStore().setHideAmounts(true)
    const w = await panel(m.refs.lidlFar)
    // The words stay; every amount, in the review's words too, is hidden.
    expect(text(w.find('[data-why]'))).toMatch(/^Why it waits: Your row/)
    expect(text(w.find('[data-statement]'))).toMatch(/^From the statement: Card Payment/)
    const said = sayings(w.element)
    for (const digits of ['12.40', '12,40', '0.00']) expect(said).not.toContain(digits)
    for (const b of w.findAll('button')) {
      expect(`${b.attributes('aria-label') ?? ''} ${b.attributes('title') ?? ''}`).not.toMatch(
        /\d+[.,]\d{2}/,
      )
    }
    expect(w.findAll('[data-why] button').map(text)).toEqual(['•••'])
  })

  it('marks a line changed since Pavel looked, or refused at the last Import', async () => {
    const m = await h.month()
    h.store.changedSince = [m.refs.lidlFar]
    const w = await panel(m.refs.lidlFar)
    expect(text(w.find('[data-mark]'))).toBe(
      'Changed since you looked: what it does now is not what the review showed when you chose Import.',
    )
    h.store.changedSince = []
    h.store.refused = [m.refs.lidlFar]
    await settle()
    expect(text(w.find('[data-mark]'))).toBe(
      'Not imported at the last Import: the row it writes to was deleted meanwhile.',
    )
  })

  it('a refused choice says why and keeps the panel open', async () => {
    const m = await h.month()
    const w = await panel(m.refs.uber)
    vi.spyOn(h.store, 'decide').mockRejectedValueOnce(
      new RowTakenTwiceError(m.rows.uberLate.id, [m.refs.lidlFar, m.refs.uber]),
    )
    await click(w.find(`[data-candidate="${m.rows.uberLate.id}"]`), 'Add to this row')
    expect(text(w.find('[data-refusal]'))).toBe(
      'Your row is taken by the line "Lidl" of 9 Nov: decide that line otherwise first.',
    )
    expect(w.emitted('close')).toBeUndefined()
  })

  it('shows the review’s own reason of a refused decision through the refusal', async () => {
    const m = await h.month()
    const w = await panel(m.refs.uber)
    vi.spyOn(h.store, 'decide').mockRejectedValueOnce(
      new DecisionRefusedError(m.refs.uber, 'The row you chose is no longer there.'),
    )
    await click(w.find(`[data-candidate="${m.rows.uberLate.id}"]`), 'Add to this row')
    const refusal = w.find('[data-refusal]')
    expect(text(refusal)).toBe('The row you chose is no longer there.')
    expect(refusal.attributes('role')).toBe('alert')
    expect(w.emitted('close')).toBeUndefined()
  })

  it('a row another line took meanwhile is refused, naming that line, and nothing is staged', async () => {
    const m = await h.month()
    // Uber's panel is open on the row at 18:31 while nahkauf, staged before it, is given that row.
    const w = await panel(m.refs.uber)
    const decide = h.store.decide
    vi.spyOn(h.store, 'decide').mockImplementationOnce(async (ref, d) => {
      await decide(m.refs.nahkauf, { kind: 'pick', transaction_id: m.rows.uberLate.id })
      h.tick()
      await decide(ref, d)
    })
    await click(w.find(`[data-candidate="${m.rows.uberLate.id}"]`), 'Add to this row')
    expect(text(w.find('[data-refusal]'))).toBe(
      'Your row is taken by the line "nahkauf" of 5 Nov: decide that line otherwise first.',
    )
    expect(h.lineOf(m.refs.nahkauf).proposal).toMatchObject({
      transaction_id: m.rows.uberLate.id,
    })
    // The refused choice was never staged: Uber has none, and its default, which the review now
    // gives the other row, is ticked by itself, not by the choice.
    expect(h.store.staged.find((l) => l.ref === m.refs.uber)?.choice).toBeNull()
    expect(h.lineOf(m.refs.uber).proposal).not.toMatchObject({
      transaction_id: m.rows.uberLate.id,
    })
    expect(w.emitted('close')).toBeUndefined()
  })
})

describe('WaitPanel: a pending line and its completed lines', () => {
  /** A made-up account PDF booking Lidl −12.34 on each of `days` ('Jan 5, 2026'). */
  function twoLidlPdf(days = ['Jan 5, 2026', 'Jan 6, 2026']): File {
    const run = (value: string, x: number, y: number, size: number): TextRun => ({
      page: 1,
      x,
      y,
      size,
      width: value.length * size * 0.5,
      text: value,
    })
    mocks.pdfjs = fakePdfjs([
      [
        ...page(
          1,
          days.map((day, i) =>
            pdfRow(day, 'Lidl', {
              out: '€12.34',
              balance: `€${(456.78 - 12.34 * i).toFixed(2)}`,
              sub: ['Card: ******1234'],
            }),
          ),
        ),
        run('Revolut Bank UAB', 365, 760, 8),
        run('Account transactions from January 1, 2026 to January 31, 2026', 40, 725, 12),
      ].sort(compareRuns),
    ])
    return new File([new TextEncoder().encode('%PDF-1.7\nstatement')], 'statement.pdf', {
      type: 'application/pdf',
    })
  }
  const PDF_CURRENT = 'revolut-pdf|Current|EUR|'
  const pendingLidl = () =>
    cardPayment('Lidl', '2026-01-02 18:41:07', '-12.34', {
      State: 'PENDING',
      'Completed Date': '',
      Balance: '',
    })
  async function dropPdf(days?: string[]) {
    h.tick()
    await h.store.addFiles([twoLidlPdf(days)])
    const pdf = h.store.files.find((f) => f.name === 'statement.pdf')!
    h.tick()
    await h.store.answerPart(pdf.id, PDF_CURRENT, { account_id: h.ids.revolut })
    return pdf
  }

  it('words each staged completed line it may be, and decides the one picked', async () => {
    const pending = await dropOne(pendingLidl(), 'older.csv')
    const pdf = await dropPdf()
    expect(h.lineOf(pending)).toMatchObject({ reason: 'pending_completed', locked: true })
    const w = await panel(pending)
    expect(text(w.find('[data-why]'))).toBe(
      'Why it waits: Pending at the bank; 2 completed lines may be it.',
    )
    expect(text(w.find('[data-statement]'))).toBe(
      `From the statement: Card Payment · "Lidl" · started 2 Jan 18:41:07 (Berlin time) · pending · ${money(-1234)} · fee ${money(0)}`,
    )
    const completed = w.findAll('[data-completed-by]')
    expect(
      completed.map((c) => [text(c.find('[data-words]')), text(c.find('[data-amount]'))]),
    ).toEqual([
      ['5 Jan · Revolut EUR · "Lidl" · in this review', money(-1234)],
      ['6 Jan · Revolut EUR · "Lidl" · in this review', money(-1234)],
    ])
    expect(completed.map((c) => labels(c))).toEqual([['This is it'], ['This is it']])
    expect(buttonIn(completed[1]!, 'This is it').attributes('aria-label')).toBe(
      'This is it: Lidl, 6 Jan',
    )
    expect(labels(w.find('[data-choices]'))).toEqual(['Ignore'])
    await click(completed[1]!, 'This is it')
    expect(decisionOf(pending)).toEqual({ kind: 'completed_by', ref: `${pdf.id}:1` })
    // One payment: it shows as the completed line it is.
    expect(h.lineOf(`${pdf.id}:1`).merged).toContain(pending)
    expect(w.emitted('close')).toHaveLength(1)
  })

  /** Lidl → Groceries, live: the lines imported first need a category to go in (STAGE-08.19). */
  async function lidlInGroceries() {
    h.tick()
    await h.store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'Lidl', prefix: false, kind: null, sign: null },
      outcome: { category_id: h.ids.groceries },
    })
  }

  it('words each recorded completed line it may be', async () => {
    await lidlInGroceries()
    const pdf = await dropPdf()
    h.tick()
    await h.store.setTicked([`${pdf.id}:0`, `${pdf.id}:1`], true)
    h.tick()
    await h.store.importSelected()
    h.store.dismissResult()
    const pending = await dropOne(pendingLidl(), 'older.csv')
    const line = h.lineOf(pending)
    expect(line).toMatchObject({ reason: 'pending_completed' })
    const w = await panel(pending)
    const completed = w.findAll('[data-completed-by]')
    expect(completed.map((c) => text(c.find('[data-words]')))).toEqual([
      '5 Jan · Revolut EUR · "Lidl" · from an earlier import',
      '6 Jan · Revolut EUR · "Lidl" · from an earlier import',
    ])
    const ids = line.choices.flatMap((c) =>
      c.kind === 'completed_by' && 'line_id' in c ? [c.line_id] : [],
    )
    expect(ids).toHaveLength(2)
    await click(completed[0]!, 'This is it')
    const chosen = decisionOf(pending)
    expect(chosen).toMatchObject({ kind: 'completed_by' })
    expect(ids).toContain((chosen as { line_id: string }).line_id)
    expect(h.lineOf(pending).proposal).toMatchObject({
      action: 'replace',
      line_id: (chosen as { line_id: string }).line_id,
    })
  })

  it('a completed line one of several pending rows may be offers Update it on each row', async () => {
    // Two pending Lidl payments of the same day and amount, imported while pending.
    await lidlInGroceries()
    const older = await h.drop(
      csv(
        pendingLidl(),
        cardPayment('Lidl', '2026-01-02 19:05:00', '-12.34', {
          State: 'PENDING',
          'Completed Date': '',
          Balance: '',
        }),
      ),
      'older.csv',
    )
    h.tick()
    await h.store.answerPart(older.id, CURRENT_PART, { account_id: h.ids.revolut })
    h.tick()
    await h.store.setTicked([`${older.id}:0`, `${older.id}:1`], true)
    h.tick()
    await h.store.importSelected()
    h.store.dismissResult()
    // The account PDF books one Lidl three days later: it may complete either.
    const pdf = await dropPdf(['Jan 5, 2026'])
    const ref = `${pdf.id}:0`
    const line = h.lineOf(ref)
    expect(line).toMatchObject({ group: 'waits', reason: 'ambiguous', locked: true })
    const rows = line.candidates.map((c) => c.transaction.id)
    expect(rows).toHaveLength(2)
    const w = await panel(ref)
    const candidates = w.findAll('[data-candidate]')
    expect(candidates.map((c) => labels(c))).toEqual([['Update it'], ['Update it']])
    expect(candidates.map((c) => text(c.find('[data-gap]')))).toEqual([
      'time from a bank statement · pending at an earlier import',
      'time from a bank statement · pending at an earlier import',
    ])
    expect(text(w.find('[data-default]'))).toBe('No default: it stays here until you choose.')
    const second = candidates[1]!.attributes('data-candidate')!
    await click(candidates[1]!, 'Update it')
    expect(decisionOf(ref)).toEqual({
      kind: 'update_pending',
      overwrite: true,
      transaction_id: second,
    })
    expect(h.lineOf(ref)).toMatchObject({
      group: 'completes',
      ticked: true,
      proposal: { action: 'complete', transaction_id: second },
    })
  })

  it('a pending line seen as replaced by its completed line offers two separate transactions and Ignore', async () => {
    const uber = (state: Record<string, string>) =>
      cardPayment('Uber', '2026-11-07 18:30:20', '-7.90', state)
    const done = await dropOne(uber({ Balance: '100.00' }), 'later.csv')
    h.tick()
    await h.store.saveNow(done, h.editOf(h.lineOf(done), h.ids.household), {
      always: false,
    })
    const pending = await dropOne(
      uber({ State: 'PENDING', 'Completed Date': '', Balance: '' }),
      'earlier.csv',
    )
    expect(h.lineOf(pending)).toMatchObject({ group: 'seen', proposal: { action: 'replace' } })
    const w = await panel(pending)
    // It does not wait: its words are the review's own, without "Why it waits".
    expect(text(w.find('[data-why]'))).toBe(
      'Pending at the bank; its completed line was imported earlier.',
    )
    expect(text(w.find('[data-replaced-by]'))).toBe(
      `Its completed line: 7 Nov 18:30:20 · Revolut EUR · "Uber" · from an earlier import ${money(-790)}`,
    )
    expect(text(w.find('[data-default]'))).toBe('Default: records it with its completed line')
    expect(labels(w.find('[data-choices]'))).toEqual(['Two separate transactions', 'Ignore'])
    await click(w.find('[data-choices]'), 'Two separate transactions')
    expect(decisionOf(pending)).toEqual({ kind: 'separate' })
    expect(h.lineOf(pending).group).not.toBe('seen')
  })
})
