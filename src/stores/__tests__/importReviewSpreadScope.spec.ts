import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CURRENT_PART,
  cardPayment,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { csv, row } from '@/import/__tests__/csvFixtures'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// What a choice followed by the other lines of its text (MATCH-14.12) does not reach: only a
// line's own transaction follows it. Matching a line to the user's rows and the category of a
// move between his own accounts read the memory alone. Over the import harness's made-up month.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

describe('what a followed choice does not reach', () => {
  it('MATCH-14.12 a merchant kept on one line does not make another line of its text match a row of that merchant', async () => {
    // Two rows of the user's, the same amount, half a minute either side of the line: neither leads.
    await h.typed(-300, '2026-11-20 12:00:30', h.ids.groceries, { merchant_id: h.ids.rewe })
    await h.typed(-300, '2026-11-20 11:59:30', h.ids.groceries)
    const file = await h.drop(
      csv(
        cardPayment('Kiosk', '2026-11-20 12:00:00', '-3.00'),
        cardPayment('Kiosk', '2026-11-25 12:00:00', '-4.00'),
      ),
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const [matching, other] = [`${file.id}:0`, `${file.id}:1`]
    const waiting = { group: 'waits', reason: 'ambiguous' }
    expect(h.lineOf(matching)).toMatchObject(waiting)
    await h.store.keep(
      other,
      h.editOf(h.lineOf(other), h.ids.household, { merchant_id: h.ids.rewe }),
      { always: false },
    )
    // The same merchant would make the Rewe row lead; the line still waits for the user.
    expect(h.lineOf(matching)).toMatchObject(waiting)
    expect(h.lineOf(matching).candidates).toHaveLength(2)
  })

  it("MATCH-14.12 a merchant kept on one line is not written onto the user's row that another line of its text adds to", async () => {
    await h.typed(-300, '2026-11-20 12:00:00', h.ids.groceries)
    const file = await h.drop(
      csv(
        cardPayment('Kiosk', '2026-11-20 12:00:05', '-3.00'),
        cardPayment('Kiosk', '2026-11-25 12:00:00', '-4.00'),
      ),
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const [adding, other] = [`${file.id}:0`, `${file.id}:1`]
    expect(h.lineOf(adding)).toMatchObject({ group: 'adds', proposal: { action: 'add' } })
    await h.store.keep(
      other,
      h.editOf(h.lineOf(other), h.ids.household, { merchant_id: h.ids.rewe }),
      { always: false },
    )
    const p = h.lineOf(adding).proposal
    expect(p?.action).toBe('add')
    expect(p?.action === 'add' ? (p.patch.merchant_id ?? null) : 'not an add').toBeNull()
  })

  it('MATCH-14.12 MATCH-08.5 a move between the own accounts follows no category a line of its text was given: it keeps what the memory gives, here none', async () => {
    const m = await h.month()
    expect(h.lineOf(m.refs.pocketOut).group).toBe('pair')
    const pairCategories = () => {
      const p = h.lineOf(m.refs.pocketOut).proposal
      return p?.action === 'create' ? p.input.categories.map((c) => c.category_id) : null
    }
    expect(pairCategories()).toEqual([null])
    // A line of the same text alone, a fortnight later, given a category of its own.
    const file = await h.drop(
      csv(
        row({
          Type: 'Transfer',
          Description: 'To EUR Rainy day',
          'Started Date': '2026-11-20 09:00:00',
          'Completed Date': '2026-11-20 09:00:00',
          Amount: '-50.00',
          Balance: '300.00',
        }),
      ),
      'later.csv',
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const alone = `${file.id}:0`
    await h.store.keep(alone, h.editOf(h.lineOf(alone), h.ids.household), { always: false })
    expect(h.store.staged.find((l) => l.ref === alone)!.choice?.edit).toBeDefined()
    expect(pairCategories()).toEqual([null])
  })
})
