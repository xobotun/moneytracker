import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { ShortId } from '@/db/shortId'
import type { MoneyLoverMode } from '@/import/types'
import { csv } from '@/import/__tests__/csvFixtures'
import { dialogLineOf } from '../dialogLine'
import {
  cardPayment,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The transaction dialog of a MoneyLover line (moneylover plan, Task 24): its nine fields under
// "MoneyLover's row" in place of the bank's line. Every export, row and amount is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const HEADER = 'ID,Note,Amount,Category,Account,Currency,Date,Event,Exclude Report'
const partOf = (account: string) => `moneylover-csv|${account}|EUR|`

async function walletAdds(...extra: ImportRuleInput[]) {
  h.tick()
  const stamp = new Date().toISOString()
  const list: ImportRuleInput[] = [
    moneyLoverPartRule(
      partOf('Wallet'),
      { account_id: h.ids.cash as ShortId, mode: 'add' as MoneyLoverMode },
      [],
    ),
    ...extra,
  ]
  await held.db!.transaction((tx) => held.importRules!.saveIn(tx, list, stamp))
}

describe('dialogLineOf for a MoneyLover line', () => {
  it("MLOVER-07.3 the dialog of a create line shows MoneyLover's row: all nine fields, titled for it", async () => {
    await walletAdds({
      source: 'moneylover-csv',
      account_id: null,
      pattern: { type: 'ml_category', name: 'Household' },
      outcome: { category_id: h.ids.household },
    })
    await h.drop(
      [HEADER, '7,Bus ticket,-2.40,Household,Wallet,EUR,02/11/2026,Weekend trip,false'].join('\n') +
        '\n',
    )
    const staged = h.store.moneyloverStaged.find((l) => l.line.text === 'Bus ticket')!
    const line = dialogLineOf(staged.ref)!
    expect(line).not.toBeNull()
    expect(line.rawTitle).toBe("MoneyLover's row")
    expect(line.raw.split('\n')).toEqual([
      'ID: 7',
      'Note: Bus ticket',
      'Amount: -2.40',
      'Category: Household',
      'Account: Wallet',
      'Currency: EUR',
      'Date: 02/11/2026',
      'Event: Weekend trip',
      'Exclude Report: false',
    ])
    // The bank's line stands for a bank line only.
    expect(line.sources).toBeNull()
    expect(line.crop).toBeNull()
    expect(line.textLabel).toBe('Bus ticket')
    // No text rule is learnt from a MoneyLover note (the dialog hides its Always box).
    expect(line.noRule).toBe(true)
    // MLOVER-07.3: what Add creates: a row with a date only, the mapped category, the note.
    expect(line.input).toMatchObject({
      transaction_at_source: 'date',
      description__user: 'Bus ticket',
    })
    expect(line.input.categories.map((c) => c.category_id)).toEqual([h.ids.household])
  })

  it('with two files staged, a MoneyLover line still shows its own row, not file sources', async () => {
    await walletAdds({
      source: 'moneylover-csv',
      account_id: null,
      pattern: { type: 'ml_category', name: 'Household' },
      outcome: { category_id: h.ids.household },
    })
    await h.drop(csv(cardPayment('Lidl', '2026-11-03 17:20:00', '-9.99')), 'bank.csv')
    await h.drop(
      [HEADER, '7,Bus ticket,-2.40,Household,Wallet,EUR,02/11/2026,,false'].join('\n') + '\n',
      'export.csv',
    )
    const staged = h.store.moneyloverStaged.find((l) => l.line.text === 'Bus ticket')!
    const line = dialogLineOf(staged.ref)!
    expect(h.store.files.length).toBeGreaterThan(1)
    expect(line.sources).toBeNull()
    expect(line.raw).toContain('Note: Bus ticket')
  })

  it("a bank line's dialog keeps the bank's line and its Always rule", async () => {
    const month = await h.month()
    const line = dialogLineOf(month.refs.lidl)!
    expect(line.rawTitle).toBeUndefined()
    expect(line.noRule).toBeUndefined()
    expect(line.raw).toContain('Lidl')
  })
})
