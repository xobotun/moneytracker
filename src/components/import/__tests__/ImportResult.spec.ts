import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { settle } from '@/components/tags/__tests__/dom'
import { moneyAmount } from '@/db/MoneyAmount'
import type { UUID } from '@/db/uuid'
import { UNDO_BLOCKED, UNDO_SUPERSEDED } from '@/import/undo'
import type { BalanceCheck, CommitResult } from '@/import/types'
import { useLayoutStore } from '@/stores/layout'
import { useTransactionsStore } from '@/stores/transactions'
import ImportView from '@/views/ImportView.vue'
import ImportResult from '../ImportResult.vue'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'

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
    account_ids: [h.ids.revolut],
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
    expect(rows[1]!.text()).toContain('✓ matches')
    expect(rows[0]!.text()).toContain('Revolut EUR')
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
    await waiting.find('button').trigger('click')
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
