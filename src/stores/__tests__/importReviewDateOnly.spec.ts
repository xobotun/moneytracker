import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  BERLIN,
  CURRENT_PART,
  RAINY_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { rowChangeWords } from '@/components/import/selection'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { Transaction } from '@/db/types'
import { csv, row } from '@/import/__tests__/csvFixtures'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The import store and rows with a date only (`transaction_at_source` `date`): what the dialog
// opens for a line with no time of day, and what the Import result says of Pavel's rows it
// changed. Every value is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const live = async (id: string) =>
  (await held.transactions!.list()).find((t) => t.id === id) as Transaction

async function dropCurrent(...rows: string[]) {
  const file = await h.drop(csv(...rows), 'statement.csv')
  h.tick()
  await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
  return file
}

describe('a line booked at 00:00 UTC that adds to a row of Pavel’s', () => {
  // 01:00 in Berlin in March is 00:00 UTC: a booking with no time of day.
  const debit = row({
    Type: 'Transfer',
    Description: 'Direct debit Insurance',
    'Started Date': '2026-03-05 01:00:00',
    'Completed Date': '2026-03-05 01:00:00',
    Amount: '-24.99',
    Balance: '500.00',
  })

  it('opens in the dialog as a date only, as the review plans it', async () => {
    await h.typed(-2499, '2026-03-05 15:00:00', h.ids.household)
    const file = await dropCurrent(debit)
    const ref = `${file.id}:0`
    expect(h.lineOf(ref).proposal?.action).toBe('add')
    const input = h.store.draftInputOf(ref)!
    expect(input.transaction_at_source).toBe('date')
    expect(input.transaction_at).toEqual(momentFromWallSeconds('2026-03-05', '01:00:00', BERLIN))
  })

  it('kept with a note and made a transaction of its own, it stays a date only', async () => {
    const mine = await h.typed(-2499, '2026-03-05 15:00:00', h.ids.household)
    const file = await dropCurrent(debit)
    const ref = `${file.id}:0`
    const input = h.store.draftInputOf(ref)!
    // What the dialog keeps for a clock left as it was: the line's own moment and source.
    h.tick()
    await h.store.keep(
      ref,
      {
        input: {
          ...input,
          description__user: 'insurance',
          categories: [
            {
              category_id: h.ids.household,
              amount__from: input.amount__from,
              amount__to: input.amount__to,
            },
          ],
        },
        newTags: [],
      },
      { applyToOthers: false, always: false },
    )
    h.tick()
    await h.store.decide(ref, { kind: 'separate' })
    h.tick()
    await h.store.setTicked([ref], true)
    await h.store.importSelected()
    const made = (await held.transactions!.list()).filter(
      (t) => t.amount__from.value === 2499 && t.id !== mine.id,
    )
    expect(made).toHaveLength(1)
    expect(made[0]!.transaction_at_source).toBe('date')
  })
})

describe('a lone first leg made a transfer by its other side', () => {
  it('reads as a transfer between his accounts, not as a row of his that got the bank’s data', async () => {
    // An earlier Import saved a move out of Current with no far side.
    const out = await h.drop(
      csv(
        row({
          Type: 'Transfer',
          Description: 'To EUR Rainy day',
          'Started Date': '2026-11-08 09:00:00',
          'Completed Date': '2026-11-08 09:00:00',
          Amount: '-30.00',
          Balance: '970.00',
        }),
      ),
      'out.csv',
    )
    h.tick()
    await h.store.answerPart(out.id, CURRENT_PART, { account_id: h.ids.revolut })
    const outRef = `${out.id}:0`
    h.tick()
    await h.store.saveNow(outRef, h.editOf(h.lineOf(outRef), h.ids.savings), {
      applyToOthers: false,
      always: false,
    })
    const leg = (await held.transactions!.list()).find((t) => t.amount__from.value === 3000)!
    expect([leg.account_id__from, leg.account_id__to]).toEqual([h.ids.revolut, null])
    // The Rainy day statement brings its other side.
    const file = await h.drop(
      csv(
        row({
          Type: 'Transfer',
          Product: 'Deposit',
          Description: 'To EUR Rainy day',
          'Started Date': '2026-11-08 09:00:00',
          'Completed Date': '2026-11-08 09:00:00',
          Amount: '30.00',
          Balance: '30.00',
        }),
      ),
      'rainy.csv',
    )
    h.tick()
    await h.store.answerPart(file.id, RAINY_PART, { account_id: h.ids.rainy })
    const ref = `${file.id}:0`
    h.tick()
    await h.store.decide(ref, { kind: 'link_transfer', transaction_id: leg.id })
    h.tick()
    await h.store.setTicked([ref], true)
    const result = await h.store.importSelected()
    const linked = await live(leg.id)
    expect([linked.account_id__from, linked.account_id__to]).toEqual([h.ids.revolut, h.ids.rainy])
    expect(result).toMatchObject({ pairs: 1, added: 0, added_time: 0 })
  })
})

describe('the Import result counts a transfer of Pavel’s that a pair added to', () => {
  const amount = moneyAmount(20000, 2, 'EUR')
  const pocketMove = (product: string, cents: string, balance: string) =>
    row({
      Type: 'Transfer',
      Product: product,
      Description: 'To EUR Rainy day',
      'Started Date': '2026-11-06 09:00:00',
      'Completed Date': '2026-11-06 09:00:00',
      Amount: cents,
      Balance: balance,
    })

  it('TZ-13.7 a date-only transfer given the bank’s time: one row added, its time changed', async () => {
    const mine = await h.typed(-20000, '2026-11-06 12:00:00', h.ids.savings, {
      account_id__to: h.ids.rainy,
      amount__to: amount,
      categories: [{ category_id: h.ids.savings, amount__from: amount, amount__to: amount }],
      transaction_at_source: 'date',
    })
    const file = await dropCurrent(
      pocketMove('Current', '-200.00', '700.00'),
      pocketMove('Deposit', '200.00', '200.00'),
    )
    h.tick()
    await h.store.answerPart(file.id, RAINY_PART, { account_id: h.ids.rainy })
    h.tick()
    await h.store.answerPrompt({ kind: 'transfer_category' }, h.ids.savings)
    const line = h.lineOf(`${file.id}:0`)
    expect(line.refs).toHaveLength(2)
    expect(line.proposal).toMatchObject({ action: 'add', transaction_id: mine.id })

    const result = await h.store.importSelected()
    const after = await live(mine.id)
    expect(after.transaction_at).toEqual(momentFromWallSeconds('2026-11-06', '09:00:00', BERLIN))
    expect(after.transaction_at_source).toBe('bank')
    // Both legs wrote the one row: it counts once, as a row of his that got the bank's data.
    expect(result).toMatchObject({ pairs: 0, added: 1, added_time: 1, created: 0 })
    expect(
      rowChangeWords({
        of: result.added,
        total: result.added_total,
        parts: result.added_parts,
        time: result.added_time,
        past: true,
      }),
    ).toBe('its time changed to match the bank')
  })
})
