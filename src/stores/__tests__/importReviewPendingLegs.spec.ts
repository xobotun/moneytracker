import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { SyncedSettingsRepository } from '@/db/repositories/SyncedSettingsRepository'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import { HOME_ZONE } from '@/db/SyncedSettingKey'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { closeWorld, newWorld, type World } from '@/import/__tests__/commitWorld'
import { BERLIN, FEES, HOUSEHOLD, JOINT, REVOLUT } from '@/import/__tests__/reviewFixtures'
import { writtenOf } from '@/import/reviewPatch'
import { useAccountsStore } from '../accounts'
import { useImportStore } from '../importReview'
import { useTagsStore } from '../tags'
import { useTransactionsStore } from '../transactions'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// Both legs of one transfer, each seen by its own account's statement, pending first and completed
// later, imported in every order through the import store (review, Import, Undo): the transfer
// stays one transaction and each balance ends as the bank says (MTKR-359, MTKR-360). Every
// statement line, amount and name is made up.

const CURRENT = 'revolut-csv|Current|EUR|'
const SEEDED = '2026-10-01T09:00:00.000Z'

let w: World
let store: ReturnType<typeof useImportStore>

beforeEach(async () => {
  setActivePinia(createPinia())
  w = await newWorld()
  held.db = w.db
  held.settings = new SettingsRepository(w.db)
  held.tags = w.tags
  held.tagDetails = new TagDetailsRepository(w.db)
  held.accounts = new AccountsRepository(w.db)
  held.accountGroupings = new AccountGroupingsRepository(w.db)
  held.transactions = w.transactions
  held.balanceCorrections = new BalanceCorrectionsRepository(w.db)
  held.importLines = w.lines
  held.importRules = w.rules
  held.appliedRates = new AppliedRatesRepository(w.db)
  held.stagingDb = w.stagingDb
  held.staging = w.staging
  held.rateService = {
    ensure: async () => 0,
    ensureMany: vi.fn(async () => 0),
    lastAskFailed: () => false,
  }
  await new SyncedSettingsRepository(w.db).set(HOME_ZONE, BERLIN)
  store = useImportStore()
  await store.load()
  await store.answerPrompt({ kind: 'fee' }, FEES)
})

afterEach(async () => {
  for (const s of [store, useTransactionsStore(), useAccountsStore(), useTagsStore()]) s.$dispose()
  await new Promise((resolve) => setTimeout(resolve, 10))
  for (const key of Object.keys(held) as (keyof typeof held)[]) held[key] = null
  await closeWorld(w)
})

/** Pavel's transfer Revolut EUR → Joint EUR of 50.00 € / 50.00 €, typed at 15:00 on 7 Nov. */
async function typedTransfer(): Promise<Transaction> {
  const amount = moneyAmount(5000, 2, 'EUR')
  const typed = await w.transactions.create({
    account_id__from: REVOLUT,
    account_id__to: JOINT,
    amount__from: amount,
    amount__to: amount,
    transaction_at: momentFromWallSeconds('2026-11-07', '15:00:00', BERLIN),
    transaction_at_source: 'typed',
    date_override: null,
    tags: [],
    categories: [{ category_id: null, amount__from: amount, amount__to: amount }],
    location_lat: null,
    location_lon: null,
    location_id: null,
  })
  await store.load()
  return typed
}

/** "From Pavel → Household": a rule that gives the receiving line a category when it is new. */
async function receivingRule(): Promise<void> {
  await w.db.transaction((tx) =>
    w.rules.saveIn(
      tx,
      [
        {
          source: null,
          account_id: null,
          pattern: { type: 'text', text: 'From Pavel', prefix: false, kind: null, sign: null },
          outcome: { category_id: HOUSEHOLD },
        },
      ],
      SEEDED,
    ),
  )
  await store.load()
}

const unsettled = { State: 'PENDING', 'Completed Date': '', Balance: '' }
/** Revolut EUR's line of the transfer: 50.00 € out, with `fee`, started at `started`. */
const outLine = (fee: string, pending = false, started = '2026-11-07 15:00:20') =>
  row({
    Type: 'Transfer',
    Description: 'To Pavel Joint',
    'Started Date': started,
    'Completed Date': '2026-11-08 09:00:00',
    Amount: '-50.00',
    Fee: fee,
    ...(pending ? unsettled : {}),
  })
/** Joint EUR's line of the transfer: 50.00 € in, with `fee` taken on the way, started at `started`. */
const inLine = (fee: string, pending = false, started = '2026-11-07 15:00:30') =>
  row({
    Type: 'Transfer',
    Description: 'From Pavel',
    'Started Date': started,
    'Completed Date': '2026-11-08 09:00:10',
    Amount: '50.00',
    Fee: fee,
    ...(pending ? unsettled : {}),
  })

/** Drops a CSV of `account`'s statement and answers its Current part. */
async function drop(name: string, account: ShortId, ...rows: string[]) {
  await store.addFiles([new File([csv(...rows)], name, { type: 'text/csv' })])
  const file = store.files.find((f) => f.name === name)!
  await store.answerPart(file.id, CURRENT, { account_id: account })
  return file
}

/** The balance each account's cache holds, in cents: Revolut EUR, then Joint EUR. */
async function balances(): Promise<number[]> {
  const out: number[] = []
  for (const id of [REVOLUT, JOINT]) {
    const [r] = await w.db.exec<{ v: number }>(
      'SELECT balance_value AS v FROM accounts WHERE id = ?',
      [id],
    )
    out.push(r!.v)
  }
  return out
}

const transactions = () => w.transactions.listForImport([REVOLUT, JOINT], '2000-01-01')
/** A transaction's amounts and parts, in cents: `[from, to, [category, from, to]…]`. */
const shape = (t: Transaction) => [
  t.amount__from.value,
  t.amount__to.value,
  t.categories.map((c) => [c.category_id, c.amount__from.value, c.amount__to.value]),
]
/** The recorded lines: account, state, whether a transaction, the fee part each wrote. */
async function records(): Promise<string[]> {
  const lines = await w.lines.inPeriod(
    [REVOLUT, JOINT],
    new Date('2000-01-01'),
    new Date('2100-01-01'),
  )
  return lines
    .map((l) => {
      const fee = writtenOf(l).fee_part
      const part = fee
        ? `${fee.category_id} ${fee.amount__from.value}->${fee.amount__to.value}`
        : '-'
      const who = l.account_id === REVOLUT ? 'revolut' : 'joint'
      const kind = l.line_key.endsWith('|pending') ? 'pending' : 'done'
      return `${who} ${kind} ${l.state} ${l.transaction_id === null ? 'none' : 'row'} ${part}`
    })
    .sort()
}

/** Each review line's preview, as `shape` gives it. */
const previews = () => store.review!.lines.map((l) => (l.preview ? shape(l.preview) : null))

async function firstImport(...files: [string, ShortId, string][]) {
  for (const [name, account, line] of files) await drop(name, account, line)
  const first = await store.importSelected()
  expect(first.lines).toBe(files.length)
  store.dismissResult()
}

/** What the bank says once both legs completed: 50.10 € left Revolut EUR, 49.80 € reached Joint EUR. */
const BANK = [
  5010,
  4980,
  [
    [null, 5000, 4980],
    [FEES, 10, 0],
  ],
]

describe('one transfer, both legs pending, then both completed in one Import (MTKR-359)', () => {
  it.each([
    ['Import selected', true, 'importSelected'],
    ['Import all as is', true, 'importAllAsIs'],
    ['Import selected', false, 'importSelected'],
  ] as const)(
    'MATCH-12.15 each completed leg completes its own side of the one transaction (%s; a rule names a category for the receiving line: %s)',
    async (_name, rule, how) => {
      if (rule) await receivingRule()
      const typed = await typedTransfer()
      await firstImport(
        ['rev-pending.csv', REVOLUT, outLine('0.00', true)],
        ['joint-pending.csv', JOINT, inLine('0.00', true)],
      )
      expect((await transactions()).map(shape)).toEqual([[5000, 5000, [[null, 5000, 5000]]]])
      expect(await balances()).toEqual([-5000, 5000])
      const afterFirst = await records()

      await drop('rev-done.csv', REVOLUT, outLine('0.10'))
      await drop('joint-done.csv', JOINT, inLine('0.20'))
      const shown = store.review!.lines.map((l) => [l.group, l.proposal?.action])
      // Each line previews the transfer as the two write it together.
      expect(previews()).toEqual([BANK, BANK])
      const second = await store[how]()

      expect(second.lines).toBe(2)
      const rows = await transactions()
      expect(rows.map((t) => t.id)).toEqual([typed.id])
      expect(rows.map(shape)).toEqual([BANK])
      expect(await balances()).toEqual([-5010, 4980])
      expect(shown).toEqual([
        ['completes', 'complete'],
        ['completes', 'complete'],
      ])
      expect(store.staged).toEqual([])
      // Each completed line recorded on the transfer, the fee part Revolut's own; the pending rows replaced.
      expect(await records()).toEqual([
        'joint done joined row -',
        'joint pending replaced row -',
        `revolut done joined row ${FEES} 10->0`,
        'revolut pending replaced row -',
      ])

      await store.undoLast(second.stamp!)

      expect((await transactions()).map(shape)).toEqual([[5000, 5000, [[null, 5000, 5000]]]])
      expect(await balances()).toEqual([-5000, 5000])
      expect(await records()).toEqual(afterFirst)
      expect(store.staged).toHaveLength(2)

      // Imported again, the same.
      expect((await store[how]()).lines).toBe(2)
      expect((await transactions()).map(shape)).toEqual([BANK])
      expect(await balances()).toEqual([-5010, 4980])
    },
  )

  it.each([
    ['the paying leg', 'out'],
    ['the receiving leg', 'in'],
  ] as const)(
    'MATCH-12.15 completed in two Imports, %s first: each completes its own side of the one transaction',
    async (_name, first) => {
      const typed = await typedTransfer()
      await firstImport(
        ['rev-pending.csv', REVOLUT, outLine('0.00', true)],
        ['joint-pending.csv', JOINT, inLine('0.00', true)],
      )
      const done: Record<'out' | 'in', [string, ShortId, string]> = {
        out: ['rev-done.csv', REVOLUT, outLine('0.10')],
        in: ['joint-done.csv', JOINT, inLine('0.20')],
      }
      const [one, two] = first === 'out' ? [done.out, done.in] : [done.in, done.out]

      await drop(...one)
      expect(store.review!.lines.map((l) => [l.group, l.proposal?.action])).toEqual([
        ['completes', 'complete'],
      ])
      expect((await store.importSelected()).lines).toBe(1)
      store.dismissResult()
      const between = { balances: await balances(), records: await records() }
      expect(between.balances).toEqual(first === 'out' ? [-5010, 5000] : [-5000, 4980])

      await drop(...two)
      expect(store.review!.lines.map((l) => [l.group, l.proposal?.action])).toEqual([
        ['completes', 'complete'],
      ])
      const last = await store.importSelected()

      expect(last.lines).toBe(1)
      const rows = await transactions()
      expect(rows.map((t) => t.id)).toEqual([typed.id])
      expect(rows.map((t) => [t.amount__from.value, t.amount__to.value])).toEqual([[5010, 4980]])
      expect(await balances()).toEqual([-5010, 4980])

      await store.undoLast(last.stamp!)

      expect({ balances: await balances(), records: await records() }).toEqual(between)
    },
  )

  it("MATCH-12.15 a receiving leg's fee equal to the paying leg's: the fee part stays the paying leg's alone", async () => {
    await typedTransfer()
    await firstImport(
      ['rev-pending.csv', REVOLUT, outLine('0.00', true)],
      ['joint-pending.csv', JOINT, inLine('0.00', true)],
    )

    await drop('rev-done.csv', REVOLUT, outLine('0.10'))
    await drop('joint-done.csv', JOINT, inLine('0.10'))
    expect((await store.importSelected()).lines).toBe(2)

    expect((await transactions()).map(shape)).toEqual([
      [
        5010,
        4990,
        [
          [null, 5000, 4990],
          [FEES, 10, 0],
        ],
      ],
    ])
    expect(await balances()).toEqual([-5010, 4990])
    // Joint's line recorded no fee part: the one there is Revolut's, which a later fee of Joint's never resizes.
    expect(await records()).toEqual([
      'joint done joined row -',
      'joint pending replaced row -',
      `revolut done joined row ${FEES} 10->0`,
      'revolut pending replaced row -',
    ])
  })

  it("MATCH-12.15 the receiving leg's own fee part follows its bank's fee when the paying leg's completion beside it resizes the parts", async () => {
    await typedTransfer()
    // Joint's pending line wrote its fee part, Bank fees 0.20 € → 0.00 €.
    await firstImport(
      ['rev-pending.csv', REVOLUT, outLine('0.00', true)],
      ['joint-pending.csv', JOINT, inLine('0.20', true)],
    )
    expect((await transactions()).map(shape)).toEqual([
      [
        5000,
        4980,
        [
          [null, 4980, 4980],
          [FEES, 20, 0],
        ],
      ],
    ])
    const afterFirst = await records()
    // The fee category answered anew: Revolut's completion at another amount takes Joint's part,
    // no longer the answer's, to its price in proportion.
    await store.answerPrompt({ kind: 'fee' }, HOUSEHOLD)
    await drop(
      'rev-done.csv',
      REVOLUT,
      row({
        Type: 'Transfer',
        Description: 'To Pavel Joint',
        'Started Date': '2026-11-07 15:00:20',
        'Completed Date': '2026-11-08 09:00:00',
        Amount: '-54.00',
        Fee: '0.10',
      }),
    )
    await drop('joint-done.csv', JOINT, inLine('0.30'))
    const second = await store.importAllAsIs()

    expect(second.lines).toBe(2)
    // Joint's part is still the one its line wrote, so it takes the bank's new fee, 0.30 €.
    expect((await transactions()).map(shape)).toEqual([
      [
        5410,
        4970,
        [
          [null, 5370, 4970],
          [HOUSEHOLD, 10, 0],
          [FEES, 30, 0],
        ],
      ],
    ])
    expect(await balances()).toEqual([-5410, 4970])
    expect(await records()).toEqual([
      `joint done joined row ${FEES} 30->0`,
      `joint pending replaced row ${FEES} 20->0`,
      `revolut done joined row ${HOUSEHOLD} 10->0`,
      'revolut pending replaced row -',
    ])

    await store.undoLast(second.stamp!)

    expect(await records()).toEqual(afterFirst)
    expect(await balances()).toEqual([-5000, 4980])
  })

  it('MATCH-12.15 the same on a transfer the import made from the two pending legs', async () => {
    // Both legs started at one second: a pair, made a transfer of its own (MATCH-08).
    const started = '2026-11-07 15:00:20'
    await firstImport(
      ['rev-pending.csv', REVOLUT, outLine('0.00', true)],
      ['joint-pending.csv', JOINT, inLine('0.00', true, started)],
    )
    const [made] = await transactions()
    expect([made!.account_id__from, made!.account_id__to]).toEqual([REVOLUT, JOINT])
    expect(await balances()).toEqual([-5000, 5000])

    await drop('rev-done.csv', REVOLUT, outLine('0.10'))
    await drop('joint-done.csv', JOINT, inLine('0.20', false, started))
    const shown = store.review!.lines.map((l) => [l.group, l.proposal?.action])
    const second = await store.importSelected()

    expect(second.lines).toBe(2)
    expect(shown).toEqual([
      ['completes', 'complete'],
      ['completes', 'complete'],
    ])
    const rows = await transactions()
    expect(rows.map((t) => t.id)).toEqual([made!.id])
    expect(await balances()).toEqual([-5010, 4980])
    expect(rows.map((t) => [t.amount__from.value, t.amount__to.value])).toEqual([[5010, 4980]])

    await store.undoLast(second.stamp!)

    expect((await transactions()).map((t) => t.id)).toEqual([made!.id])
    expect(await balances()).toEqual([-5000, 5000])
  })

  it.each([
    ['the receiving leg', false],
    ['each leg', true],
  ] as const)(
    'MATCH-12.15 %s completed near its pending start, not at its second, waits with its own pending row proposed, and its tick completes it with the other leg',
    async (_name, both) => {
      const typed = await typedTransfer()
      await firstImport(
        ['rev-pending.csv', REVOLUT, outLine('0.00', true)],
        ['joint-pending.csv', JOINT, inLine('0.00', true)],
      )

      const rev = await drop(
        'rev-done.csv',
        REVOLUT,
        outLine('0.10', false, both ? '2026-11-07 15:00:25' : '2026-11-07 15:00:20'),
      )
      const joint = await drop(
        'joint-done.csv',
        JOINT,
        inLine('0.20', false, '2026-11-07 15:00:35'),
      )
      const near = both ? [`${rev.id}:0`, `${joint.id}:0`] : [`${joint.id}:0`]
      for (const ref of near) {
        const l = store.review!.lines.find((x) => x.ref === ref)!
        expect([l.group, l.proposal?.action, l.locked]).toEqual(['waits', 'complete', false])
        expect(l.proposal).toMatchObject({ transaction_id: typed.id })
      }

      await store.setTicked(near, true)
      // Built again (a tick alone patches the shown review), each previews the joined write.
      await store.load()
      expect(previews()).toEqual([BANK, BANK])
      const second = await store.importSelected()

      expect(second.lines).toBe(2)
      expect((await transactions()).map(shape)).toEqual([BANK])
      expect(await balances()).toEqual([-5010, 4980])
    },
  )
})

describe("one Import holding a transfer's add and its other leg's completion (MTKR-360)", () => {
  it.each([
    ['the receiving leg pending, the paying leg added with its completion', 'in'],
    ['the paying leg pending, the receiving leg added with its completion', 'out'],
  ] as const)('MATCH-12.16 goes in as one write of the transfer: %s', async (_name, pendingLeg) => {
    const typed = await typedTransfer()
    await firstImport(
      pendingLeg === 'in'
        ? ['joint-pending.csv', JOINT, inLine('0.00', true)]
        : ['rev-pending.csv', REVOLUT, outLine('0.00', true)],
    )
    expect(await balances()).toEqual([-5000, 5000])
    const afterFirst = await records()

    await drop('rev-done.csv', REVOLUT, outLine('0.10'))
    await drop('joint-done.csv', JOINT, inLine('0.20'))
    expect(previews()).toEqual([BANK, BANK])
    const second = await store.importSelected()

    expect(second.lines).toBe(2)
    expect(store.error).toBeNull()
    const rows = await transactions()
    expect(rows.map((t) => t.id)).toEqual([typed.id])
    expect(rows.map(shape)).toEqual([BANK])
    expect(await balances()).toEqual([-5010, 4980])
    expect(store.staged).toEqual([])
    expect(await records()).toEqual(
      pendingLeg === 'in'
        ? [
            'joint done joined row -',
            'joint pending replaced row -',
            `revolut done joined row ${FEES} 10->0`,
          ]
        : [
            'joint done joined row -',
            `revolut done joined row ${FEES} 10->0`,
            'revolut pending replaced row -',
          ],
    )

    await store.undoLast(second.stamp!)

    expect((await transactions()).map(shape)).toEqual([[5000, 5000, [[null, 5000, 5000]]]])
    expect(await balances()).toEqual([-5000, 5000])
    expect(await records()).toEqual(afterFirst)
    expect(store.staged).toHaveLength(2)

    // Imported again, the same.
    expect((await store.importSelected()).lines).toBe(2)
    expect((await transactions()).map(shape)).toEqual([BANK])
    expect(await balances()).toEqual([-5010, 4980])
  })
})
