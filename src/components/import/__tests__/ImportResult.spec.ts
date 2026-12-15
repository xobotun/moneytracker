import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { button as domButton, settle } from '@/components/tags/__tests__/dom'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { moneyAmount } from '@/db/MoneyAmount'
import type { UUID } from '@/db/uuid'
import { UNDO_BLOCKED, UNDO_SUPERSEDED } from '@/import/undo'
import type { BalanceCheck, CommitResult } from '@/import/types'
import { useLayoutStore } from '@/stores/layout'
import { useTransactionsStore } from '@/stores/transactions'
import ImportView from '@/views/ImportView.vue'
import ImportResult from '../ImportResult.vue'
import { csv } from '@/import/__tests__/csvFixtures'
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

const EUR = (cents: number) => moneyAmount(cents, 2, 'EUR')

/** The month, imported (its ticked lines), and the summary the store shows. */
async function imported(): Promise<CommitResult> {
  await h.month()
  h.tick()
  const result = await h.store.importSelected()
  expect(h.store.result).toEqual(result)
  return result
}

/** Navigation is watched, not followed: the real Transactions page is a lazy chunk. */
const watchNavigation = () => vi.spyOn(h.router!, 'push').mockResolvedValue(undefined)

const button = (w: VueWrapper, label: string) =>
  w.findAll('button').find((b) => b.text().includes(label))

/** A balance check made up around the harness's accounts. */
function check(over: Partial<BalanceCheck> = {}): BalanceCheck {
  return {
    model: 'per_line',
    product: 'Current',
    account_ids: [h.ids.revolut],
    files: [],
    first_day: '2026-11-01',
    last_day: '2026-11-14',
    app: EUR(67910),
    statement: EUR(67910),
    waiting: [],
    ignored: [],
    unmatched_rows: [],
    probable_opening: null,
    ...over,
  }
}

/** A summary around the real stamp of the last Import, with the given balance checks. */
function summary(stamp: string, after: BalanceCheck[]): CommitResult {
  return {
    stamp,
    lines: 3,
    files: 1,
    created: 2,
    pairs: 0,
    added: 1,
    added_total: 0,
    added_parts: 0,
    added_time: 0,
    completed: 0,
    ignored: 0,
    not_again: 0,
    still_waiting: 0,
    after,
  }
}

describe('ImportResult', () => {
  it('words what the import did', async () => {
    const result = await imported()
    const w = await h.mount(ImportResult, { props: { result } })
    const text = w.text()
    expect(result).toMatchObject({ created: 2, pairs: 1, added: 1, not_again: 1, still_waiting: 4 })
    expect(text).toContain('Imported 5 lines from 1 file')
    expect(text).toContain('2 new transactions')
    expect(text).toContain('1 transfer between your own accounts')
    expect(text).toContain("1 row you typed got the bank's data; nothing of yours changed")
    expect(text).toContain('1 not imported again')
    expect(text).toContain('4 still wait for you here; they stay until you decide')
    // An outcome that did not happen is not worded.
    expect(text).not.toContain('pending row')
    expect(text).not.toContain('0 ignored')
    expect(button(w, 'Import more files')).toBeDefined()
    expect(button(w, `Review the ${result.still_waiting} that wait`)).toBeDefined()
  })

  it('says what the adds changed of his rows, and that nothing changed only when nothing did (call 5)', async () => {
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
    h.tick()
    const result = await h.store.importSelected()
    expect(result).toMatchObject({ added: 3, added_total: 1, added_parts: 1, added_time: 1 })
    const w = await h.mount(ImportResult, { props: { result } })
    expect(w.text()).toContain(
      "3 rows you typed got the bank's data; on 1 of them the total changed to match the bank, on 1 of them the fee became a part of its own, and on 1 of them the time changed to match the bank",
    )
    expect(w.text()).not.toContain('nothing of yours changed')
  })

  it('words the change of one row, or of all of them', async () => {
    const words = async (over: Partial<CommitResult>) => {
      const w = await h.mount(ImportResult, { props: { result: { ...summary('x', []), ...over } } })
      const text = w.text()
      w.unmount()
      return text
    }
    expect(await words({ added: 1, added_total: 1 })).toContain(
      "1 row you typed got the bank's data; its total changed to match the bank",
    )
    expect(await words({ added: 1, added_parts: 1 })).toContain(
      "1 row you typed got the bank's data; its fee became a part of its own",
    )
    expect(await words({ added: 2, added_total: 2 })).toContain(
      "2 rows you typed got the bank's data; on both the total changed to match the bank",
    )
    expect(await words({ added: 3, added_parts: 3 })).toContain(
      "3 rows you typed got the bank's data; on all 3 the fee became a part of its own",
    )
    expect(await words({ added: 1, added_total: 1, added_time: 1 })).toContain(
      "1 row you typed got the bank's data; its total changed to match the bank, and its time changed to match the bank",
    )
  })

  it('words a commit that wrote only ignores as Ignored, never Imported', async () => {
    const result = { ...summary('x', []), lines: 2, created: 0, added: 0, ignored: 2 }
    const w = await h.mount(ImportResult, { props: { result } })
    expect(w.text()).toContain('Ignored 2 lines from 1 file')
    expect(w.text()).not.toContain('Imported')
  })

  it('emits review and more', async () => {
    const result = await imported()
    const w = await h.mount(ImportResult, { props: { result } })
    await button(w, 'that wait')!.trigger('click')
    await button(w, 'Import more files')!.trigger('click')
    expect(w.emitted('review')).toHaveLength(1)
    expect(w.emitted('more')).toHaveLength(1)
  })

  it('Show these opens the Transactions list filtered to the import', async () => {
    const result = await imported()
    const w = await h.mount(ImportResult, { props: { result } })
    const push = watchNavigation()
    const n = result.created + result.pairs + result.added + result.completed
    await button(w, `Show these ${n} in Transactions`)!.trigger('click')
    expect(push).toHaveBeenCalledWith({
      path: '/transactions',
      query: { imported: result.stamp },
    })
  })

  it('Undo takes the import back and returns to the review', async () => {
    const m = await h.month()
    h.tick()
    const result = await h.store.importSelected()
    const w = await h.mount(ImportView)
    expect(w.find('[data-import-result]').exists()).toBe(true)
    const undo = vi.spyOn(h.store, 'undoLast')
    await button(w, 'Undo this import')!.trigger('click')
    await settle()
    expect(undo).toHaveBeenCalledWith(result.stamp)
    expect(h.store.result).toBeNull()
    expect(w.find('[data-import-result]').exists()).toBe(false)
    // The lines are back in the review, with the ones that waited.
    expect(h.store.phase).toBe('review')
    const refs = h.store.review!.lines.flatMap((l) => l.refs)
    expect(refs).toContain(m.refs.lidl)
    expect(refs).toContain(m.refs.rewe)
  })

  it('says on the page when Undo goes through but cannot put the lines back', async () => {
    await h.month()
    h.tick()
    await h.store.importSelected()
    const w = await h.mount(ImportView)
    vi.spyOn(held.staging!, 'restoreIn').mockRejectedValueOnce(new Error('the disk is full'))
    await button(w, 'Undo this import')!.trigger('click')
    await settle()
    // The result screen is gone, so the page says it.
    expect(w.find('[data-import-result]').exists()).toBe(false)
    expect(w.text()).toContain('The import is undone, but its lines could not be put back')
    expect(w.text()).toContain('the disk is full')
  })

  it('does not promise to remove rules or tags', async () => {
    const result = await imported()
    const w = await h.mount(ImportResult, { props: { result } })
    expect(w.text()).toContain('Rules and tags it made stay')
  })

  it('says why Undo is gone once a row changed', async () => {
    const result = await imported()
    const created = (
      await h.db.exec<{ id: UUID }>(
        `SELECT id FROM transactions WHERE updated_at_utc = ? AND deleted_at_utc IS NULL`,
        [result.stamp],
      )
    )[0]!
    const stores = useTransactionsStore()
    h.tick()
    await stores.update(created.id, { description__user: 'edited since' })
    await settle()
    const w = await h.mount(ImportResult, { props: { result } })
    expect(button(w, 'Undo this import')).toBeUndefined()
    expect(w.find('[data-undo-gone]').text()).toBe(UNDO_BLOCKED)
  })

  it('says why Undo is gone once another import went in after this one', async () => {
    const first = await imported()
    await h.drop(
      'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n' +
        'CARD_PAYMENT,Current,2026-11-20 10:00:00,2026-11-21 10:00:00,Lidl,-3.00,0.00,EUR,COMPLETED,670.00\n',
      'later.csv',
    )
    const refs = h.store.staged.filter(
      (l) => l.line.amount.value === -300 || l.line.amount.value === 300,
    )
    expect(refs.length).toBeGreaterThan(0)
    h.tick()
    await h.store.importSelected()
    expect(h.store.undoStamp).not.toBe(first.stamp)
    const w = await h.mount(ImportResult, { props: { result: first } })
    expect(button(w, 'Undo this import')).toBeUndefined()
    expect(w.find('[data-undo-gone]').text()).toBe(UNDO_SUPERSEDED)
  })

  it('keeps the page and says why once when Undo is refused', async () => {
    const result = await imported()
    const w = await h.mount(ImportResult, { props: { result } })
    const before = w.text()
    // The rows change after the page last checked, as a sync does: Undo is still offered, then refused.
    const created = (
      await h.db.exec<{ id: UUID }>(
        `SELECT id FROM transactions WHERE updated_at_utc = ? AND deleted_at_utc IS NULL`,
        [result.stamp],
      )
    )[0]!
    h.tick()
    await h.db.run(`UPDATE transactions SET updated_at_utc = ? WHERE id = ?`, [
      new Date().toISOString(),
      created.id,
    ])
    expect(h.store.canUndo).toBe(true)
    await button(w, 'Undo this import')!.trigger('click')
    await settle()
    const refusal = w.find('[data-refusal]')
    expect(refusal.text()).toContain('Nothing was undone')
    expect(refusal.text()).toContain(UNDO_BLOCKED)
    // Said once: the standing reason gives way to the refusal, and the result stays.
    expect(w.text().split(UNDO_BLOCKED)).toHaveLength(2)
    expect(w.find('[data-undo-gone]').exists()).toBe(false)
    expect(h.store.result).toEqual(result)
    expect(w.text().replace(refusal.text(), '')).toContain('Imported 5 lines from 1 file')
    expect(w.text()).not.toBe(before)
  })

  it('says a balance in two currencies is not compared', async () => {
    const { stamp } = await (async () => {
      await h.month()
      return h.store.importSelected()
    })()
    const result = summary(stamp, [
      check({ app: EUR(70000), statement: moneyAmount(67910, 2, 'USD') }),
    ])
    const w = await h.mount(ImportResult, { props: { result } })
    const row = w.find('[data-balance-row]')
    expect(row.find('[data-currencies]').text()).toBe('in different currencies, not compared')
    expect(row.find('[data-matches]').exists()).toBe(false)
    expect(row.find('[data-differs]').exists()).toBe(false)
  })

  it('explains a difference by the waiting lines', async () => {
    const m = await h.month()
    const { stamp } = await h.store.importSelected()
    const waiting = [m.refs.nahkauf, m.refs.uber]
    const result = summary(stamp, [
      check({ app: EUR(70000), statement: EUR(67910), waiting }),
      check({ account_ids: [h.ids.rainy], app: EUR(20000), statement: EUR(20000) }),
    ])
    const w = await h.mount(ImportResult, { props: { result } })
    const rows = w.findAll('[data-balance-row]')
    expect(rows[0]!.find('[data-differs]').text()).toContain('differs by')
    expect(rows[0]!.find('[data-differs]').text()).toContain('20.90')
    expect(rows[0]!.find('[data-differs]').text()).toContain('2 lines still wait')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.text()).toContain('Revolut EUR')
    expect(w.find('[data-matches]').text()).toContain('Rainy day')
  })

  it('STAGE-07.13 the balances that match share one line per day, and a difference keeps its own row', async () => {
    const { stamp } = await (async () => {
      await h.month()
      return h.store.importSelected()
    })()
    const result = summary(stamp, [
      check({ app: EUR(67910), statement: EUR(67910) }),
      check({ account_ids: [h.ids.rainy], product: 'Deposit', app: EUR(5), statement: EUR(5) }),
      check({ account_ids: [h.ids.holiday], product: 'Deposit', app: EUR(6), statement: EUR(6) }),
      check({
        account_ids: [h.ids.joint],
        last_day: '2026-11-03',
        app: EUR(7),
        statement: EUR(7),
      }),
      check({ account_ids: [h.ids.cash], app: EUR(100), statement: EUR(90) }),
    ])
    const w = await h.mount(ImportResult, { props: { result } })
    const lines = w.findAll('[data-matches]').map((l) => l.text().replace(/\s+/g, ' '))
    expect(lines).toEqual([
      expect.stringMatching(
        /^✓ All 3 accounts match the statement of 14 Nov 2026: Revolut EUR, Rainy day, Holiday$/,
      ),
      expect.stringMatching(/^✓ Joint EUR matches the statement of 3 Nov 2026$/),
    ])
    const rows = w.findAll('[data-balance-row]')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.find('[data-differs]').text()).toContain('differs by')
  })

  describe('the waiting lines fold', () => {
    async function waitingList() {
      const m = await h.month()
      const { stamp } = await h.store.importSelected()
      const result = summary(stamp, [
        check({ app: EUR(70000), statement: EUR(67910), waiting: [m.refs.nahkauf, m.refs.uber] }),
      ])
      const w = await h.mount(ImportResult, { props: { result } })
      return w
    }
    const openRows = (w: VueWrapper) => w.findAll('[data-waiting] button[aria-label^="Open"]')

    it('STAGE-21.1 folds from the button at the start and from the one at the end, and unfolds again', async () => {
      const w = await waitingList()
      expect(openRows(w)).toHaveLength(2)
      const start = w.find('[data-waiting-fold="start"]')
      const end = w.find('[data-waiting-fold="end"]')
      expect(start.attributes('aria-label')).toMatch(/^Collapse Lines still waiting/)
      expect(start.attributes('aria-expanded')).toBe('true')
      await start.trigger('click')
      expect(openRows(w)).toHaveLength(0)
      expect(w.find('[data-waiting]').text()).toContain('Lines still waiting')
      expect(w.find('[data-waiting]').text()).toContain('2')
      expect(w.find('[data-waiting-fold="start"]').attributes('aria-label')).toMatch(/^Expand /)
      expect(w.find('[data-waiting-fold="start"]').attributes('aria-expanded')).toBe('false')
      expect(w.find('[data-waiting-fold="end"]').exists()).toBe(false)
      await w.find('[data-waiting-fold="start"]').trigger('click')
      expect(openRows(w)).toHaveLength(2)
      await w.find('[data-waiting-fold="end"]').trigger('click')
      expect(openRows(w)).toHaveLength(0)
      expect(end.exists()).toBe(true)
    })

    it('STAGE-21.1 scrolls the list header into view when it folds from the end', async () => {
      const w = await waitingList()
      const scrolled: Element[] = []
      const had = Element.prototype.scrollIntoView
      Element.prototype.scrollIntoView = function (this: Element) {
        scrolled.push(this)
      }
      try {
        await w.find('[data-waiting-fold="start"]').trigger('click')
        expect(scrolled).toHaveLength(0)
        await w.find('[data-waiting-fold="start"]').trigger('click')
        await w.find('[data-waiting-fold="end"]').trigger('click')
        expect(scrolled).toHaveLength(1)
        expect(scrolled[0]!.hasAttribute('data-waiting-header')).toBe(true)
      } finally {
        Element.prototype.scrollIntoView = had
      }
    })

    it('STAGE-21.1 keeps the fold on this device', async () => {
      const w = await waitingList()
      await w.find('[data-waiting-fold="start"]').trigger('click')
      expect(useLayoutStore().collapsedWaitingLists).toHaveLength(1)
    })
  })

  it('shows a waiting line with its fee, as the review row does', async () => {
    const m = await h.month()
    const result = summary('x', [
      check({ app: EUR(70000), statement: EUR(67910), waiting: [m.refs.yerevan] }),
    ])
    const w = await h.mount(ImportResult, { props: { result } })
    // Yerevan City: 14.93 and a 0.15 fee on top.
    expect(w.find('[data-waiting]').text()).toMatch(/15\.08/)
    expect(w.find('[data-waiting]').text()).not.toMatch(/14\.93/)
  })

  it('links a possible starting income without calling it wrong', async () => {
    const income = await h.typed(-500000, '2026-10-01 09:00:00', h.ids.interest, {
      account_id__from: null,
      account_id__to: h.ids.revolut,
    })
    const stamp = new Date().toISOString()
    const result = summary(stamp, [
      check({ app: EUR(100000), statement: EUR(50000), probable_opening: income.id }),
    ])
    const w = await h.mount(ImportResult, { props: { result } })
    const push = watchNavigation()
    const block = w.find('[data-probable-opening]')
    expect(block.text()).toContain(
      'This income may be your starting money counted twice, or a row recorded differently:',
    )
    expect(w.text().toLowerCase()).not.toContain('wrong')
    await block.find('button').trigger('click')
    expect(push).toHaveBeenCalledWith({ path: '/transactions', query: { edit: income.id } })
  })

  /**
   * The month imported with two incomes of Pavel's in the statement's period that no line made: one
   * that brings the app up to the statement's balance, and a starting income of 500.00 that the app
   * holds on top of it, which is what the check names as the possible opening money.
   */
  async function importedWithOpening() {
    const m = await h.month()
    await h.typed(-98351, '2026-11-01 08:00:00', h.ids.interest, {
      account_id__from: null,
      account_id__to: h.ids.revolut,
    })
    const opening = await h.typed(-50000, '2026-11-02 09:00:00', h.ids.interest, {
      account_id__from: null,
      account_id__to: h.ids.revolut,
      description__user: 'Start',
    })
    h.tick()
    const result = await h.store.importSelected()
    const first = result.after.find((c) => c.account_ids.includes(h.ids.revolut))!
    expect(first.probable_opening).toBe(opening.id)
    return { m, opening, result, first }
  }

  const correctionRows = () =>
    h.db.exec<{
      id: string
      account_id: string
      balance_value: number
      balance_scale: number
      corrected_at_local: string
      note: string | null
    }>('SELECT * FROM balance_corrections WHERE deleted_at_utc IS NULL')

  it('offers to turn a possible starting income into a correction', async () => {
    const { opening, first } = await importedWithOpening()
    const w = await h.mount(ImportView)
    await settle()
    const offer = button(w, 'Turn into a correction')!
    expect(offer.classes()).toContain('p-button-outlined')
    // Asking changes nothing.
    await offer.trigger('click')
    await settle()
    expect(document.body.textContent).toContain(
      'Turn the income of 500.00€ on 2 Nov 2026 into a balance correction? The income goes, and Revolut EUR is set to 500.00€ at that moment.',
    )
    expect(await correctionRows()).toHaveLength(0)
    expect(await useTransactionsStore().find(opening.id)).not.toBeNull()
    // Cancel keeps everything.
    domButton('Cancel').click()
    await settle()
    expect(await useTransactionsStore().find(opening.id)).not.toBeNull()

    await button(w, 'Turn into a correction')!.trigger('click')
    await settle()
    domButton('Turn into a correction').click()
    await settle()

    expect(await useTransactionsStore().find(opening.id)).toBeNull()
    const corrections = await correctionRows()
    expect(corrections).toHaveLength(1)
    expect(corrections[0]).toMatchObject({
      account_id: h.ids.revolut,
      balance_value: 50000,
      balance_scale: 2,
      note: 'Start',
    })
    expect(corrections[0]!.corrected_at_local.slice(0, 10)).toBe('2026-11-02')
    // The check was worked out again: the app's balance moved, and the income is no longer named.
    const now = h.store.result!.after.find((c) => c.account_ids.includes(h.ids.revolut))!
    expect(now.app).not.toEqual(first.app)
    expect(now.probable_opening).toBeNull()
    expect(w.find('[data-probable-opening]').exists()).toBe(false)
    expect(w.find('[data-differs]').exists() || w.find('[data-matches]').exists()).toBe(true)
  })

  it('keeps Undo for the rows the import wrote after an income was turned into a correction', async () => {
    const { m, result } = await importedWithOpening()
    const w = await h.mount(ImportView)
    await settle()
    await button(w, 'Turn into a correction')!.trigger('click')
    await settle()
    domButton('Turn into a correction').click()
    await settle()
    expect(h.store.canUndo).toBe(true)
    await button(w, 'Undo this import')!.trigger('click')
    await settle()
    expect(h.store.result).toBeNull()
    expect(h.store.undoStamp).not.toBe(result.stamp)
    expect(await correctionRows()).toHaveLength(1)
    expect(h.store.review!.lines.flatMap((l) => l.refs)).toContain(m.refs.lidl)
  })

  it('shows the refusal when the row is no longer an income', async () => {
    const { opening } = await importedWithOpening()
    const w = await h.mount(ImportView)
    await settle()
    // The row is deleted after the result was shown.
    await useTransactionsStore().remove(opening.id)
    await button(w, 'Turn into a correction')!.trigger('click')
    await settle()
    domButton('Turn into a correction').click()
    await settle()
    expect(w.find('[data-probable-opening] [data-refusal]').text()).toContain(
      'This row is no longer an income, so it was not turned into a correction.',
    )
    expect(await correctionRows()).toHaveLength(0)
  })

  it('says so when the balances cannot be checked again after the conversion', async () => {
    const { opening } = await importedWithOpening()
    const w = await h.mount(ImportView)
    await settle()
    vi.spyOn(h.store, 'recheckBalances').mockRejectedValue(new Error('disk gone'))
    await button(w, 'Turn into a correction')!.trigger('click')
    await settle()
    domButton('Turn into a correction').click()
    await settle()
    expect(await useTransactionsStore().find(opening.id)).toBeNull()
    expect(w.find('[data-probable-opening] [data-refusal]').text()).toBe(
      'The income is now a correction, but the balances could not be checked again (disk gone).',
    )
  })

  it('hides the amounts of the question while amounts are hidden', async () => {
    await importedWithOpening()
    useLayoutStore().hideAmounts = true
    const w = await h.mount(ImportView)
    await settle()
    await button(w, 'Turn into a correction')!.trigger('click')
    await settle()
    expect(document.body.textContent).toContain('Turn the income of')
    expect(document.body.textContent).not.toContain('500.00')
  })

  it('lists the rows and lines that did not match', async () => {
    const m = await h.month()
    const { stamp } = await h.store.importSelected()
    const mine = m.rows.uberEarly
    const result = summary(stamp, [
      check({
        waiting: [m.refs.uber],
        unmatched_rows: [mine.id],
        ignored: [
          {
            id: '00000000-0000-7000-8000-000000000001' as UUID,
            text: 'Coffee Shop',
            day: '2026-11-02',
            amount: EUR(-250),
          },
          {
            id: '00000000-0000-7000-8000-000000000002' as UUID,
            text: 'Undated',
            day: '',
            amount: EUR(-100),
          },
        ],
      }),
    ])
    const w = await h.mount(ImportResult, { props: { result } })
    const push = watchNavigation()
    const unmatched = w.find('[data-unmatched]')
    expect(unmatched.text()).toContain('Your rows no bank line matched')
    await unmatched.find('button').trigger('click')
    expect(push).toHaveBeenCalledWith({ path: '/transactions', query: { edit: mine.id } })
    // The result is the store's, so it is still there when the page comes back.
    expect(h.store.result).not.toBeNull()

    const ignored = w.find('[data-ignored]')
    expect(ignored.text()).toContain('Lines you ignored')
    expect(ignored.text()).toContain('Coffee Shop')
    expect(ignored.text()).toContain('2.50')
    expect(ignored.text()).toContain('Undated')
    expect(ignored.text()).not.toContain('Invalid')

    const waiting = w.find('[data-waiting]')
    expect(waiting.text()).toContain('Lines still waiting')
    expect(waiting.text()).toContain('Uber')
    await waiting.find('button[aria-label^="Open"]').trigger('click')
    expect(w.emitted('open')).toEqual([[m.refs.uber]])
  })

  it('hides amounts in the balance table', async () => {
    const { stamp } = await (async () => {
      await h.month()
      return h.store.importSelected()
    })()
    await useLayoutStore().setHideAmounts(true)
    const result = summary(stamp, [check({ app: EUR(70000), statement: EUR(67910) })])
    const w = await h.mount(ImportResult, { props: { result } })
    const table = w.find('[data-balance-row]').text()
    expect(table).toContain('differs by')
    expect(table).not.toMatch(/\d{2,}[.,]\d{2}/)
    expect(w.find('[data-balance-row]').html()).not.toContain('679')
    expect(w.find('[data-balance-row]').html()).not.toContain('20.90')
  })
})
