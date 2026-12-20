import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setActivePinia } from 'pinia'
import {
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import type { MoneyLoverLineView } from '@/import/moneylover/types'
import type { MoneyLoverMode, ReviewLine } from '@/import/types'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The final fix round of the MoneyLover import (MTKR-366): the store end to end over made-up
// exports. The device is in Berlin (the harness); every export, row and amount is invented.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(async () => {
  setActivePinia(h.pinia)
  await teardownImportHarness(h)
})

type MlLine = ReviewLine & { ml: MoneyLoverLineView }

const HEADER = 'ID,Note,Amount,Category,Account,Currency,Date,Event,Exclude Report'
/** A MoneyLover row in EUR, `date` as the export writes it ('DD/MM/YYYY'). */
const mlRow = (
  id: number,
  note: string,
  amount: string,
  category: string,
  account: string,
  date: string,
) => `${id},${note},${amount},${category},${account},EUR,${date},,false`
const mlCsv = (...rows: string[]) => [HEADER, ...rows].join('\n') + '\n'
const partOf = (account: string) => `moneylover-csv|${account}|EUR|`

/** Live rules, as a device that answered them before holds them. */
async function rules(...list: ImportRuleInput[]) {
  h.tick()
  const stamp = new Date().toISOString()
  await held.db!.transaction((tx) => held.importRules!.saveIn(tx, list, stamp))
}
const accountRule = (account: string, id: ShortId, mode: MoneyLoverMode) =>
  moneyLoverPartRule(partOf(account), { account_id: id, mode }, [])
const categoryRule = (name: string, id: ShortId | null): ImportRuleInput => ({
  source: 'moneylover-csv',
  account_id: null,
  pattern: { type: 'ml_category', name },
  outcome: id === null ? {} : { category_id: id },
})

const mlLines = (): MlLine[] =>
  (h.store.review?.lines ?? []).filter((l): l is MlLine => l.ml !== undefined)
/** The refs of the staged MoneyLover lines whose note is `note`, in file order. */
const refsOf = (note: string) =>
  h.store.moneyloverStaged.filter((l) => l.line.text === note).map((l) => l.ref)
/** The MoneyLover review line of the (first) export row whose note is `note`. */
function mlLine(note: string): MlLine {
  const ref = refsOf(note)[0]
  if (ref === undefined) throw new Error(`no MoneyLover line "${note}" is staged`)
  const line = mlLines().find((l) => l.refs.includes(ref))
  if (line === undefined) throw new Error(`no review line shows "${note}"`)
  return line
}
const live = async (): Promise<Transaction[]> =>
  (await held.transactions!.list()).filter((t) => t.deleted_at_utc === null)
const rowOf = async (id: string) => (await held.transactions!.findById(id as never))!
const liveMlLines = async () =>
  (await held.importLines!.ofSource('moneylover-csv')).filter((l) => l.deleted_at_utc === null)

describe('a row left staged after an Import took another row of its key (MLOVER-03.2)', () => {
  it('MLOVER-03.2 MLOVER-05.7 the leftover of a contested grouping is a new row of its export: it never takes the line of the row the split recorded, and never rewrites the split', async () => {
    const { revolut, household, groceries } = h.ids
    await rules(
      accountRule('Main card', revolut, 'augment'),
      categoryRule('Household', household),
      categoryRule('Garden', groceries),
      categoryRule('Tools', household),
    )
    const row = await h.typed(-3000, '2026-11-05 14:00:00', household)
    await h.drop(
      mlCsv(
        mlRow(1, 'Hardware shop paint', '-18.00', 'Household', 'Main card', '05/11/2026'),
        mlRow(2, 'Hardware shop seeds', '-12.00', 'Garden', 'Main card', '05/11/2026'),
        mlRow(3, 'Hardware shop tools', '-12.00', 'Tools', 'Main card', '05/11/2026'),
      ),
      'ml.csv',
    )
    // Paint with seeds and paint with tools both make the 30.00: contested. Take paint and seeds.
    const seeds = refsOf('Hardware shop seeds')[0]!
    const offer = mlLine('Hardware shop paint').ml.offers.find(
      (o) => 'join' in o.set && o.refs.includes(seeds),
    )!
    await h.store.decideMoneyLover(offer)
    h.tick()
    await h.store.importSelected()
    const split = await rowOf(row.id)
    expect(split.description__user).toBe('Hardware shop paint; Hardware shop seeds')
    expect(split.categories).toHaveLength(2)

    // Tools stays staged: a row of its export of its own, not the seeds line seen again.
    const tools = mlLine('Hardware shop tools')
    expect(tools.recorded).toBeNull()
    expect(tools.ml.outcome).toBeNull()
    expect(tools.ml.fold).toBe('waits_for_statement')
    h.tick()
    await h.store.importAllAsIs()
    const after = await rowOf(row.id)
    expect(after.description__user).toBe('Hardware shop paint; Hardware shop seeds')
    expect(after.categories).toEqual(split.categories)
    expect((await liveMlLines()).map((l) => l.raw['Note']).sort()).toEqual([
      'Hardware shop paint',
      'Hardware shop seeds',
    ])
  })

  it('MLOVER-03.2 of two identical rows, the one left staged after the other was imported is added too, never seen as its twin', async () => {
    const { cash, groceries } = h.ids
    await rules(accountRule('Wallet', cash, 'add'), categoryRule('Groceries', groceries))
    await h.drop(
      mlCsv(
        mlRow(1, 'Coffee', '-3.80', 'Groceries', 'Wallet', '04/11/2026'),
        mlRow(2, 'Coffee', '-3.80', 'Groceries', 'Wallet', '04/11/2026'),
      ),
      'ml.csv',
    )
    const [first, second] = refsOf('Coffee')
    await h.store.setTicked([second!], false)
    h.tick()
    const r1 = await h.store.importSelected()
    expect(r1.created).toBe(1)
    // The second coffee is still a new row of the export: it is not the first one seen again.
    expect(h.store.moneyloverStaged.map((l) => l.ref)).toEqual([second])
    void first
    const left = mlLines().find((l) => l.refs.includes(second!))!
    expect(left.group).toBe('new')
    expect(left.ml.outcome?.kind).toBe('create')
    h.tick()
    const r2 = await h.store.importAllAsIs()
    expect(r2.created).toBe(1)
    const coffees = (await live()).filter((t) => t.description__user === 'Coffee')
    expect(coffees).toHaveLength(2)
    expect(new Set((await liveMlLines()).map((l) => l.occurrence))).toEqual(new Set([1, 2]))
  })
})
