import { describe, expect, it } from 'vitest'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import {
  balanceInstants,
  balanceKey,
  balancesAfter,
  balancesBefore,
  buildReview,
  type ReviewSnapshot,
} from '../review'
import {
  CSV_FILE,
  CSV_FILE_2,
  csv,
  csvFile,
  eur,
  expense,
  GROCERIES,
  HOLIDAY,
  instant,
  RAINY,
  recorded,
  refOf,
  REVOLUT,
  saving,
  SAVINGS_FILE,
  savingsFile,
  snapshot,
  staged,
  textRule,
} from './reviewFixtures'

// Every value is made up (never copied from a real statement).

/** The snapshot with every balance `balanceInstants` names read through `balanceAt`. */
function withBalances(
  over: Partial<ReviewSnapshot>,
  balanceAt: (account: ShortId, at: Date) => MoneyAmount | null,
): ReviewSnapshot {
  const s = snapshot(over)
  const balances = new Map<string, MoneyAmount>()
  for (const { account_id, at } of balanceInstants(s)) {
    const b = balanceAt(account_id, at)
    if (b) balances.set(balanceKey(account_id, at), b)
  }
  return { ...s, balances }
}

const deposit = (
  position: number,
  started: string,
  cents: number,
  pocket: string,
  balanceCents: number,
) =>
  csv(position, started, cents, `To EUR ${pocket}`, {
    product: 'Deposit',
    pocket,
    kind: 'transfer',
    type: 'Transfer',
    completed: started,
    balance: eur(balanceCents),
  })

const BOTH_POCKETS = csvFile({
  answers: {
    'revolut-csv|Current|EUR|': { account_id: REVOLUT },
    'revolut-csv|Deposit|EUR|Holiday': { account_id: HOLIDAY },
    'revolut-csv|Deposit|EUR|Rainy day': { account_id: RAINY },
  },
})

describe('balancesBefore', () => {
  it('a file whose opening balance continues the account’s says so', () => {
    const first = csv(0, '2026-11-07 10:00:00', -1234, 'Lidl', { balance: eur(122784) })
    const s = withBalances({ lines: [staged(CSV_FILE, first)] }, (account, at) =>
      account === REVOLUT && at.getTime() === instant('2026-11-07 10:00:00').getTime()
        ? eur(124018)
        : null,
    )
    expect(balancesBefore(s)).toEqual([
      {
        model: 'per_line',
        product: 'Current',
        account_ids: [REVOLUT],
        files: [CSV_FILE],
        first_day: '2026-11-07',
        last_day: '2026-11-07',
        app: eur(124018),
        statement: eur(124018),
        waiting: [],
        ignored: [],
        unmatched_rows: [],
        probable_opening: null,
      },
    ])
    expect(buildReview(s).before).toEqual(balancesBefore(s))
  })

  it('pockets of a product declared shared are compared as one sum, and a per-pocket statement per pocket', () => {
    const lines = [
      staged(CSV_FILE, deposit(0, '2026-11-07 08:00:00', 5000, 'Holiday', 55000)),
      staged(CSV_FILE, deposit(1, '2026-11-08 08:00:00', 2000, 'Rainy day', 57000)),
      staged(SAVINGS_FILE, saving(0, '2026-11-07', 5000, 'Deposit to "Holiday"', 35000)),
    ]
    const own: Record<string, number> = { [HOLIDAY]: 30000, [RAINY]: 20000 }
    const s = withBalances({ files: [BOTH_POCKETS, savingsFile()], lines }, (account, at) => {
      const first = at.getTime() === instant('2026-11-07 08:00:00').getTime() // the CSV's first Deposit line
      const day = at.getTime() === new Date('2026-11-07T00:00:00Z').getTime() // the savings line's date
      return (first || day) && account in own ? eur(own[account]!) : null
    })
    const checks = balancesBefore(s)
    expect(checks).toContainEqual(
      expect.objectContaining({
        model: 'shared_by_pockets',
        app: eur(50000),
        statement: eur(50000),
      }),
    )
    expect(checks.find((c) => c.model === 'shared_by_pockets')!.account_ids.sort()).toEqual(
      [HOLIDAY, RAINY].sort(),
    )
    expect(checks).toContainEqual(
      expect.objectContaining({
        model: 'per_pocket',
        account_ids: [HOLIDAY],
        app: eur(30000),
        statement: eur(30000),
      }),
    )
  })

  it('STAGE-07.13 two files of one account that agree fold into one check naming both, and two that disagree stay two', () => {
    const line = csv(0, '2026-11-07 10:00:00', -1234, 'Lidl', { balance: eur(122784) })
    const at = instant('2026-11-07 10:00:00').getTime()
    const read = (secondBalance: number) =>
      balancesBefore(
        withBalances(
          {
            files: [csvFile(), csvFile({ id: CSV_FILE_2, name: 'account-statement.pdf' })],
            lines: [
              staged(CSV_FILE, line),
              staged(CSV_FILE_2, { ...line, balance: eur(secondBalance) }),
            ],
          },
          (account, when) => (account === REVOLUT && when.getTime() === at ? eur(124018) : null),
        ),
      )
    expect(read(122784).map((c) => [c.account_ids, c.files])).toEqual([
      [[REVOLUT], [CSV_FILE, CSV_FILE_2]],
    ])
    // The second file's balance says another opening: its own check, naming only it.
    expect(read(100000).map((c) => c.files)).toEqual([[CSV_FILE], [CSV_FILE_2]])
  })

  it('skips a check whose app balance the snapshot does not hold', () => {
    const first = csv(0, '2026-11-07 10:00:00', -1234, 'Lidl', { balance: eur(122784) })
    expect(balancesBefore(snapshot({ lines: [staged(CSV_FILE, first)] }))).toEqual([])
  })
})

describe('balancesAfter', () => {
  const imported = csv(0, '2026-11-07 10:00:00', -1234, 'Lidl', { balance: eur(98766) })
  const ignoredLine = csv(1, '2026-11-08 11:00:00', -500, 'Kiosk', { balance: eur(98266) })
  const waitingLine = csv(2, '2026-11-09 12:00:00', -1199, 'nahkauf', { balance: eur(97067) })
  const rows = recorded([
    { line: imported, account: REVOLUT },
    { line: ignoredLine, account: REVOLUT, over: { state: 'skipped', transaction_id: null } },
  ])
  const made = expense(-1234, '2026-11-07 10:00:00', { id: rows[0]!.transaction_id! })
  const typed = expense(-4200, '2026-11-08 19:00:00')
  const after = (over: Partial<ReviewSnapshot>, app: MoneyAmount) =>
    withBalances(
      {
        lines: [imported, ignoredLine, waitingLine].map((l) => staged(CSV_FILE, l)),
        recorded: rows,
        linked: new Map([[made.id, made]]),
        transactions: [made, typed],
        claimed: new Map([[REVOLUT, new Set([made.id])]]),
        rules: [textRule('1', 'Lidl', GROCERIES)],
        ...over,
      },
      (account, at) =>
        account === REVOLUT && at.getTime() === instant('2026-11-09 12:00:01').getTime()
          ? app
          : null,
    )

  it('STAGE-07.13 after Import a second file of the same account folds into the same check', () => {
    const s = after(
      {
        files: [csvFile(), csvFile({ id: CSV_FILE_2, name: 'account-statement.pdf' })],
        lines: [imported, ignoredLine, waitingLine].flatMap((l) => [
          staged(CSV_FILE, l),
          staged(CSV_FILE_2, l),
        ]),
      },
      eur(92867),
    )
    const checks = balancesAfter(s, buildReview(s))
    expect(checks.map((c) => c.files)).toEqual([[CSV_FILE, CSV_FILE_2]])
  })

  it('after Import a difference names the waiting lines, the ignored lines and the rows no bank line matched', () => {
    const s = after({}, eur(92867))
    const [check] = balancesAfter(s, buildReview(s))
    expect(check).toMatchObject({
      model: 'per_line',
      account_ids: [REVOLUT],
      app: eur(92867),
      statement: eur(97067),
      waiting: [refOf(CSV_FILE, waitingLine)],
      unmatched_rows: [typed.id],
      probable_opening: null,
    })
    expect(check!.ignored).toEqual([
      { id: rows[1]!.id, text: 'Kiosk', day: '2026-11-08', amount: eur(-500) },
    ])
  })

  it('an app balance starts from a correction', () => {
    // The app's balance is what `balanceBefore` gives, a correction included, never a sum here.
    const s = after({}, eur(97067))
    expect(balancesAfter(s, buildReview(s))[0]).toMatchObject({
      app: eur(97067),
      statement: eur(97067),
    })
  })

  it('names no starting income when the app holds less than the statement', () => {
    const income = expense(-500, '2026-11-08 09:00:00', {
      account_id__from: null,
      account_id__to: REVOLUT,
    })
    const s = after({ transactions: [made, typed, income] }, eur(96567))
    expect(balancesAfter(s, buildReview(s))[0]).toMatchObject({
      app: eur(96567),
      probable_opening: null,
    })
  })

  it('names a possible starting income without calling it wrong', () => {
    const opening = expense(-50000, '2026-11-08 09:00:00', {
      account_id__from: null,
      account_id__to: REVOLUT,
    })
    const s = after({ transactions: [made, typed, opening] }, eur(147067))
    const [check] = balancesAfter(s, buildReview(s))
    expect(check).toMatchObject({
      app: eur(147067),
      statement: eur(97067),
      probable_opening: opening.id,
    })
    expect(check!.unmatched_rows).toContain(opening.id)
  })
})
