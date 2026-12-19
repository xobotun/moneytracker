import { describe, expect, it } from 'vitest'
import { buildReview } from '../review'
import {
  CASH,
  CSV_FILE,
  csv,
  csvFile,
  eur,
  expense,
  recorded,
  refOf,
  REVOLUT,
  snapshot,
  staged,
} from './reviewFixtures'

// MLOVER-07.5 (O4): the cash income a MoneyLover Import added is the other side of an ATM line.
// Every value is made up.

describe('an ATM line and the cash income a MoneyLover line added', () => {
  it('MLOVER-07.5 the lone leg wins over the new transfer the cash rule would make', () => {
    const at = '2026-11-07 10:30:00'
    const income = expense(10000, at, {
      account_id__from: null,
      account_id__to: CASH,
      categories: [],
    })
    // The row's own MoneyLover line, as the store hands it over (`recorded` gives it a row of its own).
    const [leg] = recorded([
      {
        line: csv(0, at, 10000, 'Salary from the jar', { kind: 'transfer', type: 'Transfer' }),
        account: CASH,
        over: {
          source: 'moneylover-csv',
          transaction_id: income.id,
          line_at_utc: new Date('2026-11-07T12:00:00.000Z'), // noon UTC (design §3.2)
        },
      },
    ])
    const atm = csv(0, '2026-11-07 10:00:00', -10000, 'Cash at Sparkasse', {
      kind: 'atm',
      type: 'ATM',
    })
    const line = buildReview(
      snapshot({
        files: [csvFile()],
        lines: [staged(CSV_FILE, atm)],
        loneLegs: [{ transaction: income, line: leg! }],
      }),
    ).lines.find((l) => l.refs.includes(refOf(CSV_FILE, atm)))!
    expect(line).toMatchObject({
      group: 'waits',
      reason: 'lone_leg',
      proposal: {
        action: 'add',
        transaction_id: income.id,
        patch: { account_id__from: REVOLUT, amount__from: eur(10000) },
      },
    })
  })
})
