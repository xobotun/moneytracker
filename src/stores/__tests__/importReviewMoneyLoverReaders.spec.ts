import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cardPayment,
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import type { ImportLineWrite } from '@/db/repositories/ImportLinesRepository'
import type { UUID } from '@/db/uuid'
import { asUuid } from '@/db/uuid'
import { csv } from '@/import/__tests__/csvFixtures'
import type { ImportSource } from '@/import/types'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// What the bank's readers take from import_lines when MoneyLover lines are among them (moneylover
// design §4). Every value is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const STAMP = '2026-11-28T10:00:00.000Z'
let n = 0
/** Records one import line of `source` on `transaction`, as an Import would have. */
async function record(
  source: ImportSource,
  transaction: UUID,
  state: ImportLineWrite['state'],
  at: string,
  over: Partial<ImportLineWrite> = {},
) {
  n += 1
  const line: ImportLineWrite = {
    id: asUuid(`0194e000-0000-7000-8000-${String(n).padStart(12, '0')}`),
    source,
    account_id: h.ids.cash,
    line_key: `k${n}`,
    occurrence: 1,
    line_at_utc: new Date(at),
    state,
    replaced_by: null,
    transaction_id: transaction,
    text_match: `ml${n}`,
    kind: source === 'moneylover-csv' ? 'transfer' : 'card_payment',
    raw: {},
    written: null,
    decision: [
      {
        at: STAMP,
        proposed: { outcome: 'create', reason: null, candidates: [], guesses: [] },
        chosen: { outcome: 'create', transaction_id: null, by: 'app' },
      },
    ],
    ...over,
  }
  await held.db!.transaction((tx) => held.importLines!.recordIn(tx, [line], STAMP))
}

/** The ATM line of 100.00 on 7 Nov, staged for Current → Revolut EUR; the review line it makes. */
async function stageAtm() {
  const file = await h.drop(
    csv(cardPayment('Cash at Sparkasse', '2026-11-07 10:00:00', '-100.00', { Type: 'ATM' })),
  )
  await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
  return h.lineOf(h.store.review!.lines[0]!.ref)
}

/** A cash income of 100.00 on Cash EUR, 7 Nov, a date only (noon): the other side of the ATM line. */
const cashIncome = () =>
  h.typed(-10000, '2026-11-07 12:00:00', h.ids.interest, {
    account_id__from: null,
    account_id__to: h.ids.cash,
    transaction_at_source: 'date',
  })

describe('the bank import reads MoneyLover lines', () => {
  it('MLOVER-07.5 an ATM line meets the cash income a MoneyLover line added, and waits', async () => {
    const income = await cashIncome()
    await record('moneylover-csv', income.id, 'imported', '2026-11-07T12:00:00.000Z')
    const line = await stageAtm()
    expect(line).toMatchObject({
      group: 'waits',
      reason: 'lone_leg',
      preselected: { kind: 'link_transfer', transaction_id: income.id },
    })
  })

  it('MLOVER-07.5 a cash income no line recorded is no lone leg: the ATM line makes its own transfer', async () => {
    await cashIncome()
    const line = await stageAtm()
    expect(line.reason).not.toBe('lone_leg')
  })

  it('MLOVER-07.5 a plain row a MoneyLover line added never turns a bank card payment into a lone leg', async () => {
    const income = await h.typed(-3120, '2026-11-07 12:00:00', h.ids.interest, {
      account_id__from: null,
      account_id__to: h.ids.cash,
      transaction_at_source: 'date',
    })
    await record('moneylover-csv', income.id, 'imported', '2026-11-07T12:00:00.000Z', {
      kind: 'other',
    })
    const file = await h.drop(csv(cardPayment('REWE.de', '2026-11-07 10:00:00', '-31.20')))
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const line = h.lineOf(h.store.review!.lines[0]!.ref)
    expect(line.reason).not.toBe('lone_leg')
    expect(line.preselected).not.toMatchObject({ kind: 'link_transfer' })
  })

  it('MLOVER-07.5 a row a MoneyLover line only augmented is never a lone leg', async () => {
    const income = await cashIncome()
    await record('moneylover-csv', income.id, 'joined', '2026-11-07T12:00:00.000Z')
    expect((await stageAtm()).reason).not.toBe('lone_leg')
  })

  it('MLOVER-03.6 a MoneyLover row a statement line holds now is taken from the statement line alone', async () => {
    const income = await cashIncome()
    await record('moneylover-csv', income.id, 'imported', '2026-11-07T12:00:00.000Z')
    // A statement line of another account's Import holds the row too: that entry stands.
    await record('revolut-csv', income.id, 'imported', '2026-11-07T12:00:00.000Z', {
      account_id: h.ids.joint,
      kind: 'transfer',
    })
    expect((await stageAtm()).preselected).not.toMatchObject({
      kind: 'link_transfer',
      transaction_id: income.id,
    })
  })

  it('MLOVER-06.2 a row a MoneyLover line made is still named as the possible opening money', async () => {
    await h.month()
    await h.typed(-98351, '2026-11-01 08:00:00', h.ids.interest, {
      account_id__from: null,
      account_id__to: h.ids.revolut,
    })
    const opening = await h.typed(-50000, '2026-11-02 09:00:00', h.ids.interest, {
      account_id__from: null,
      account_id__to: h.ids.revolut,
    })
    await record('moneylover-csv', opening.id, 'imported', '2026-11-02T12:00:00.000Z', {
      account_id: h.ids.revolut,
    })
    h.tick()
    const result = await h.store.importSelected()
    const check = result.after.find((c) => c.account_ids.includes(h.ids.revolut))!
    expect(check.probable_opening).toBe(opening.id)
  })

  /** What the bank import shows over the made-up month; with `ml`, a MoneyLover line on every typed row's day too. */
  async function shown(ml: boolean) {
    const month = await h.month()
    if (ml) {
      const days = ['2026-11-01', '2026-11-07', '2026-11-07', '2026-11-09']
      const typedRows = [
        month.rows.rewe,
        month.rows.uberEarly,
        month.rows.uberLate,
        month.rows.lidl,
      ].map((t) => t.id)
      for (const [i, row] of typedRows.entries()) {
        await record('moneylover-csv', row, 'imported', `${days[i]}T12:00:00.000Z`, {
          account_id: h.ids.revolut,
          text_match: 'rewe uber lidl',
        })
      }
    }
    const order = [month.rows.rewe, month.rows.uberEarly, month.rows.uberLate, month.rows.lidl].map(
      (t) => t.id,
    )
    const lines = h.store.review!.lines.map((l) => ({
      group: l.group,
      reason: l.reason,
      preselected: l.preselected,
    }))
    h.tick()
    const result = await h.store.importSelected()
    const after = result.after.map((c) => ({
      unmatched: c.unmatched_rows.map((id) => order.indexOf(id)).sort(), // by typed row, ids differ per run
      ignored: c.ignored,
      waiting: c.waiting.map((r) => r.slice(r.lastIndexOf(':'))), // the file's id differs per run
      opening: c.probable_opening,
    }))
    return { lines, after }
  }

  it('MLOVER-06.2 MoneyLover lines on the typed rows change neither the review nor the after-Import lists (the ranking reads statement lines only, `recordedStatements`)', async () => {
    const without = await shown(false)
    await teardownImportHarness(h)
    h = await setupImportHarness()
    const withMl = await shown(true)
    expect(withMl).toEqual(without)
    // The control is not empty: the typed rows no bank line matched are still named.
    expect(without.after.some((c) => c.unmatched.length > 0 && !c.unmatched.includes(-1))).toBe(
      true,
    )
  })

  it("MLOVER-06.2 a MoneyLover line on a transfer row's far leg is no bank line there (farLineOn)", async () => {
    const run = async (ml: boolean) => {
      const row = await h.typed(-10000, '2026-11-07 10:30:00', h.ids.interest, {
        account_id__from: h.ids.revolut,
        account_id__to: h.ids.cash,
      })
      if (ml) await record('moneylover-csv', row.id, 'imported', '2026-11-07T12:00:00.000Z')
      const line = await stageAtm()
      return { group: line.group, reason: line.reason, proposal: line.proposal?.action ?? null }
    }
    const without = await run(false)
    await teardownImportHarness(h)
    h = await setupImportHarness()
    expect(await run(true)).toEqual(without)
  })
})
