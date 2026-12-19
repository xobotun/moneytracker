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
import { REVOLUT_CSV_HEADER } from '@/import/revolutCsv'
import { closeWorld, newWorld, type World } from '@/import/__tests__/commitWorld'
import {
  BERLIN,
  FEES,
  GROCERIES,
  HOLIDAY,
  HOUSEHOLD,
  JOINT,
  RAINY,
} from '@/import/__tests__/reviewFixtures'
import { useAccountsStore } from '../accounts'
import { useImportStore } from '../importReview'
import { useTagsStore } from '../tags'
import { useTransactionsStore } from '../transactions'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// A pocket's pending row completed by a line naming no pocket, which its file keys under another
// of Pavel's accounts (MTKR-362): Pavel's transfer Holiday → Rainy day, the pocket's Deposit line
// pending naming Rainy day and completed naming no pocket, and Holiday's own line from Holiday's
// Current statement. Every statement line, amount and name is made up.

const CURRENT = 'revolut-csv|Current|EUR|'
const RAINY_PART = 'revolut-csv|Deposit|EUR|Rainy day'
const NO_POCKET = 'revolut-csv|Deposit|EUR|'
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

/** Pavel's transfer Holiday → Rainy day of 50.00 € / 50.00 €, typed at 15:00 on 7 Nov. */
async function typedTransfer(): Promise<Transaction> {
  const amount = moneyAmount(5000, 2, 'EUR')
  const typed = await w.transactions.create({
    account_id__from: HOLIDAY,
    account_id__to: RAINY,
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

/** "To savings" → Household: a rule that gives Holiday's line a category when it is new. */
async function holidayRule(): Promise<void> {
  await w.db.transaction((tx) =>
    w.rules.saveIn(
      tx,
      [
        {
          source: null,
          account_id: null,
          pattern: { type: 'text', text: 'To savings', prefix: false, kind: null, sign: null },
          outcome: { category_id: HOUSEHOLD },
        },
      ],
      SEEDED,
    ),
  )
  await store.load()
}

/** A text rule: lines with `text` get `outcome` when they are new. */
async function textRule(
  text: string,
  outcome: { category_id: ShortId } | { other_account_id: ShortId },
): Promise<void> {
  await w.db.transaction((tx) =>
    w.rules.saveIn(
      tx,
      [
        {
          source: null,
          account_id: null,
          pattern: { type: 'text', text, prefix: false, kind: null, sign: null },
          outcome,
        },
      ],
      SEEDED,
    ),
  )
  await store.load()
}

const unsettled = { State: 'PENDING', 'Completed Date': '', Balance: '' }
/**
 * The pocket's Deposit line of the move: pending, 50.00 € in, naming Rainy day; completed, 49.90 €
 * in, naming no pocket.
 */
const deposit = (pending: boolean) => row(pending ? DEPOSIT_PENDING : DEPOSIT_DONE)
const DEPOSIT_DONE: Record<string, string> = {
  Type: 'Transfer',
  Product: 'Deposit',
  Description: 'Savings top-up',
  'Started Date': '2026-11-07 15:00:30',
  'Completed Date': '2026-11-08 09:00:10',
  Amount: '49.90',
  Fee: '0.00',
}
const DEPOSIT_PENDING = {
  ...DEPOSIT_DONE,
  Description: 'To EUR Rainy day',
  Amount: '50.00',
  ...unsettled,
}
/** Holiday's own line of the move from its Current statement: 50.00 € out, 0.10 € fee when completed. */
const holidayLine = (pending = false) =>
  row({
    Type: 'Transfer',
    Description: 'To savings',
    'Started Date': '2026-11-07 15:00:20',
    'Completed Date': '2026-11-08 09:00:00',
    Amount: '-50.00',
    Fee: pending ? '0.00' : '0.10',
    ...(pending ? unsettled : {}),
  })

async function dropFile(name: string, ...rows: string[]) {
  await store.addFiles([new File([csv(...rows)], name, { type: 'text/csv' })])
  return store.files.find((f) => f.name === name)!
}
/** The pocket's export with its pending Deposit line, Rainy day's. */
async function dropPending() {
  const file = await dropFile('rainy-pending.csv', deposit(true))
  await store.answerPart(file.id, RAINY_PART, { account_id: RAINY })
}
/**
 * The pocket's later export with the completed Deposit line, which names no pocket (`over` changes
 * its columns): the file holds Rainy day's answer (its line naming Rainy day left staging
 * earlier), and the line is Holiday's by the answer for the lines naming no pocket, or by Pavel's
 * pick on the line (`picked`).
 */
async function dropCompleted(picked = false, over: Record<string, string> = {}) {
  const file = await dropFile('rainy-done.csv', row({ ...DEPOSIT_DONE, ...over }))
  await store.answerPart(file.id, RAINY_PART, { account_id: RAINY })
  if (!picked) await store.answerPart(file.id, NO_POCKET, { account_id: HOLIDAY })
  else {
    await store.answerPart(file.id, NO_POCKET, { line_by_line: true })
    expect(store.review!.lines.find((l) => l.ref === `${file.id}:0`)!.reason).toBe('no_pocket')
    await store.decide(`${file.id}:0`, { kind: 'account', account_id: HOLIDAY })
  }
  return `${file.id}:0`
}
/** Holiday's Current statement with its own line of the move. */
async function dropHoliday(pending = false, name = 'holiday.csv') {
  const file = await dropFile(name, holidayLine(pending))
  await store.answerPart(file.id, CURRENT, { account_id: HOLIDAY })
  return `${file.id}:0`
}

/** The balance each account's cache holds, in cents: Holiday, then Rainy day. */
async function balances(): Promise<number[]> {
  const out: number[] = []
  for (const id of [HOLIDAY, RAINY]) {
    const [r] = await w.db.exec<{ v: number }>(
      'SELECT balance_value AS v FROM accounts WHERE id = ?',
      [id],
    )
    out.push(r!.v)
  }
  return out
}

const transactions = () => w.transactions.listForImport([HOLIDAY, RAINY], '2000-01-01')
const name = (id: string | null) => (id === HOLIDAY ? 'holiday' : id === RAINY ? 'rainy' : id)
/** A transaction's accounts, amounts and parts, in cents: `[from, to, out, in, [category, out, in]…]`. */
const shape = (t: Transaction) => [
  name(t.account_id__from),
  name(t.account_id__to),
  t.amount__from.value,
  t.amount__to.value,
  t.categories.map((c) => [c.category_id, c.amount__from.value, c.amount__to.value]),
]
/** The recorded lines: the account each is recorded on, its product, pending or not, its state. */
async function records(): Promise<string[]> {
  const lines = await w.lines.inPeriod(
    [HOLIDAY, RAINY],
    new Date('2000-01-01'),
    new Date('2100-01-01'),
  )
  return lines
    .map((l) => {
      const kind = l.line_key.endsWith('|pending')
        ? 'pending'
        : l.line_key.endsWith('|reverted')
          ? 'reverted'
          : 'done'
      const tx = l.transaction_id === null ? 'none' : 'row'
      return `${name(l.account_id)} ${l.line_key.split('|')[1]} ${kind} ${l.state} ${tx}`
    })
    .sort()
}
const shown = () => store.review!.lines.map((l) => [l.group, l.proposal?.action, name(l.account_id)])

/**
 * Pavel's transfer as typed, and as the bank says once both lines completed: 50.10 € left Holiday,
 * 49.90 € reached Rainy day.
 */
const TYPED = ['holiday', 'rainy', 5000, 5000, [[null, 5000, 5000]]]
const BANK = [
  'holiday',
  'rainy',
  5010,
  4990,
  [
    [null, 5000, 4990],
    [FEES, 10, 0],
  ],
]

async function importOne(how: 'importSelected' | 'importAllAsIs' = 'importSelected') {
  const done = await store[how]()
  store.dismissResult()
  return done
}

describe("a pocket's pending row completed by a line naming no pocket (MTKR-362)", () => {
  it.each([
    ['Import all as is', 'its part', 'importAllAsIs', false],
    ['Import selected', 'its part', 'importSelected', false],
    ['Import all as is', "Pavel's pick", 'importAllAsIs', true],
  ] as const)(
    "MATCH-12.17 completes Rainy day's side in the Import that holds Holiday's own line: one transaction (%s; the line answered Holiday by %s)",
    async (_how, _by, how, picked) => {
      await holidayRule()
      const typed = await typedTransfer()
      await dropPending()
      expect((await importOne()).lines).toBe(1)
      expect((await transactions()).map(shape)).toEqual([TYPED])
      const afterFirst = await records()
      expect(afterFirst).toEqual(['rainy Deposit pending joined row'])

      const done = await dropCompleted(picked)
      const own = await dropHoliday()
      const byRef = (ref: string) => store.review!.lines.find((l) => l.ref === ref)!
      // The completion is Rainy day's line; Holiday's own line adds to its side of the transfer.
      const completing = byRef(done)
      expect([completing.group, completing.proposal?.action, name(completing.account_id)]).toEqual([
        'completes',
        'complete',
        'rainy',
      ])
      expect(byRef(own).proposal).toMatchObject({ action: 'add', transaction_id: typed.id })
      const second = await store[how]()

      expect(second.lines).toBe(2)
      expect((await transactions()).map(shape)).toEqual([BANK])
      expect(await balances()).toEqual([-5010, 4990])
      // The completed line is recorded on Rainy day, the account whose pending row it completed.
      expect(await records()).toEqual([
        'holiday Current done joined row',
        'rainy Deposit done joined row',
        'rainy Deposit pending replaced row',
      ])

      await store.undoLast(second.stamp!)

      expect((await transactions()).map(shape)).toEqual([TYPED])
      expect(await balances()).toEqual([-5000, 5000])
      expect(await records()).toEqual(afterFirst)
      expect(store.staged).toHaveLength(2)

      // Imported again, the same.
      expect((await store[how]()).lines).toBe(2)
      expect((await transactions()).map(shape)).toEqual([BANK])
      expect(await balances()).toEqual([-5010, 4990])
    },
  )

  it('MATCH-12.17 both legs pending, then both completed in one Import: each completes its own side of the one transaction', async () => {
    await holidayRule()
    const typed = await typedTransfer()
    await dropPending()
    await dropHoliday(true, 'holiday-pending.csv')
    expect((await importOne()).lines).toBe(2)
    expect((await transactions()).map(shape)).toEqual([TYPED])
    const afterFirst = await records()
    expect(afterFirst).toEqual([
      'holiday Current pending joined row',
      'rainy Deposit pending joined row',
    ])

    await dropCompleted()
    await dropHoliday()
    expect(shown()).toEqual([
      ['completes', 'complete', 'rainy'],
      ['completes', 'complete', 'holiday'],
    ])
    const second = await store.importAllAsIs()

    expect(second.lines).toBe(2)
    const rows = await transactions()
    expect(rows.map((t) => t.id)).toEqual([typed.id])
    expect(rows.map(shape)).toEqual([BANK])
    expect(await balances()).toEqual([-5010, 4990])
    expect(await records()).toEqual([
      'holiday Current done joined row',
      'holiday Current pending replaced row',
      'rainy Deposit done joined row',
      'rainy Deposit pending replaced row',
    ])

    await store.undoLast(second.stamp!)

    expect((await transactions()).map(shape)).toEqual([TYPED])
    expect(await balances()).toEqual([-5000, 5000])
    expect(await records()).toEqual(afterFirst)

    // Imported again, the same.
    expect((await store.importAllAsIs()).lines).toBe(2)
    expect((await transactions()).map(shape)).toEqual([BANK])
    expect(await balances()).toEqual([-5010, 4990])
  })

  it.each([
    ['the completed Deposit line', 'deposit'],
    ["Holiday's own line", 'holiday'],
  ] as const)(
    'MATCH-12.18 completed in a later Import than the other leg, %s first: one transaction',
    async (_name, first) => {
      await holidayRule()
      const typed = await typedTransfer()
      await dropPending()
      await importOne()

      if (first === 'deposit') await dropCompleted()
      else await dropHoliday()
      expect((await importOne('importAllAsIs')).lines).toBe(1)
      const between = { balances: await balances(), records: await records() }
      expect(between.balances).toEqual(first === 'deposit' ? [-5000, 4990] : [-5010, 5000])

      if (first === 'deposit') await dropHoliday()
      else await dropCompleted()
      expect(store.review!.lines[0]!.proposal).toMatchObject({ transaction_id: typed.id })
      const last = await store.importAllAsIs()

      expect(last.lines).toBe(1)
      const rows = await transactions()
      expect(rows.map((t) => t.id)).toEqual([typed.id])
      expect(rows.map(shape)).toEqual([BANK])
      expect(await balances()).toEqual([-5010, 4990])
      expect(await records()).toEqual([
        'holiday Current done joined row',
        'rainy Deposit done joined row',
        'rainy Deposit pending replaced row',
      ])

      await store.undoLast(last.stamp!)

      expect({ balances: await balances(), records: await records() }).toEqual(between)
    },
  )

  it.each([
    ['as it was', false],
    ['with another balance', true],
  ] as const)(
    "MATCH-12.18 a later export holding the completed line %s, its lines naming no pocket answered Holiday, writes nothing new, and Holiday's own line still adds to the transfer",
    async (_name, changed) => {
      await holidayRule()
      const typed = await typedTransfer()
      await dropPending()
      await importOne()
      await dropCompleted()
      await importOne('importAllAsIs')
      const after = { rows: (await transactions()).map(shape), balances: await balances() }
      expect(after.rows).toEqual([['holiday', 'rainy', 5000, 4990, [[null, 5000, 4990]]]])
      const recorded = await records()

      // A later export of the pocket, its columns in another order, holding the completed line again.
      const columns = REVOLUT_CSV_HEADER.split(',').reverse()
      const again = { ...DEPOSIT_DONE, ...(changed ? { Balance: '400.00' } : {}) }
      const text = [columns.join(','), row(again, columns)].join('\n') + '\n'
      await store.addFiles([new File([text], 'rainy-later.csv', { type: 'text/csv' })])
      const later = store.files.find((f) => f.name === 'rainy-later.csv')!
      await store.answerPart(later.id, NO_POCKET, { account_id: HOLIDAY })
      // Found where it was recorded, on Rainy day.
      expect(shown()).toEqual([
        changed ? ['waits', 'record', 'rainy'] : ['seen', undefined, 'holiday'],
      ])
      await store.importAllAsIs()
      store.dismissResult()

      expect((await transactions()).map(shape)).toEqual(after.rows)
      expect(await balances()).toEqual(after.balances)
      expect(await records()).toEqual(recorded)

      await dropHoliday()
      expect(store.review!.lines[0]!.proposal).toMatchObject({ transaction_id: typed.id })
      expect((await store.importAllAsIs()).lines).toBe(1)
      expect((await transactions()).map(shape)).toEqual([BANK])
      expect(await balances()).toEqual([-5010, 4990])
    },
  )

  it("MATCH-12.17 completed near the pending row's start, not at its second: it waits with Rainy day's row proposed, and its tick completes it with Holiday's own line", async () => {
    await holidayRule()
    const typed = await typedTransfer()
    await dropPending()
    await importOne()

    const done = await dropCompleted(false, { 'Started Date': '2026-11-07 15:00:45' })
    await dropHoliday()
    const near = store.review!.lines.find((l) => l.ref === done)!
    expect([near.group, near.proposal?.action, name(near.account_id), near.locked]).toEqual([
      'waits',
      'complete',
      'rainy',
      false,
    ])
    expect(near.proposal).toMatchObject({ transaction_id: typed.id })
    await store.setTicked([done], true)
    const second = await store.importSelected()

    expect(second.lines).toBe(2)
    expect((await transactions()).map(shape)).toEqual([BANK])
    expect(await balances()).toEqual([-5010, 4990])
    expect(await records()).toEqual([
      'holiday Current done joined row',
      'rainy Deposit done joined row',
      'rainy Deposit pending replaced row',
    ])
  })

  it("MATCH-12.17 completed near the pending row's start while another line near it is given that row: it is not proposed the row the other line took", async () => {
    await holidayRule()
    const typed = await typedTransfer()
    await dropPending()
    await importOne()

    // Rainy day's own export lists a line near the pending row's start too; both wait, none
    // proposed, until Pavel gives the row to that line.
    const own = await dropFile(
      'rainy-own.csv',
      row({ ...DEPOSIT_DONE, Description: 'To EUR Rainy day', 'Started Date': '2026-11-07 15:00:40' }),
    )
    await store.answerPart(own.id, RAINY_PART, { account_id: RAINY })
    const near = await dropCompleted(false, { 'Started Date': '2026-11-07 15:00:45' })
    const lineOf = (ref: string) => store.review!.lines.find((l) => l.ref === ref)!
    expect([lineOf(near).reason, lineOf(near).proposal]).toEqual(['ambiguous', null])
    await store.decide(`${own.id}:0`, {
      kind: 'update_pending',
      overwrite: true,
      transaction_id: typed.id,
    })

    expect(lineOf(`${own.id}:0`).proposal).toMatchObject({
      action: 'complete',
      transaction_id: typed.id,
    })
    expect([lineOf(near).proposal, lineOf(near).locked, lineOf(near).why]).toEqual([
      null,
      true,
      'The pending rows it may complete went to other lines.',
    ])
  })

  it("MATCH-12.17 a reverted line naming no pocket undoes Rainy day's pending row as Rainy day's line: kept, it is recorded there, and Holiday's own line adds to the transfer", async () => {
    await holidayRule()
    const typed = await typedTransfer()
    await dropPending()
    await importOne()

    const reverted = await dropCompleted(false, {
      State: 'REVERTED',
      'Completed Date': '',
      Balance: '',
      Amount: '50.00',
    })
    await dropHoliday()
    const line = store.review!.lines.find((l) => l.ref === reverted)!
    expect([line.reason, line.proposal?.action, name(line.account_id)]).toEqual([
      'pending_reverted',
      'delete',
      'rainy',
    ])
    await store.decide(reverted, { kind: 'ignore' })
    const second = await store.importSelected()

    expect(second.lines).toBe(2)
    const rows = await transactions()
    expect(rows.map((t) => t.id)).toEqual([typed.id])
    expect(await balances()).toEqual([-5010, 5000])
    expect(await records()).toEqual([
      'holiday Current done joined row',
      'rainy Deposit pending joined row',
      'rainy Deposit reverted skipped none',
    ])
  })

  it("MATCH-12.19 a new line of the completed line's text on Holiday is never guessed a transfer to Holiday", async () => {
    await holidayRule()
    await typedTransfer()
    await dropPending()
    await importOne()
    await dropCompleted()
    await importOne('importAllAsIs')
    await w.db.transaction((tx) =>
      w.rules.saveIn(
        tx,
        [
          {
            source: null,
            account_id: null,
            pattern: { type: 'text', text: 'Savings top-up', prefix: false, kind: null, sign: null },
            outcome: { category_id: HOUSEHOLD },
          },
        ],
        SEEDED,
      ),
    )
    await store.load()

    // A later export of the pocket with a new line of that text, its lines naming no pocket
    // answered Holiday: the earlier line, recorded on Rainy day, gives it no other account.
    const later = await dropFile(
      'rainy-later.csv',
      row({
        ...DEPOSIT_DONE,
        'Started Date': '2026-11-09 10:00:00',
        'Completed Date': '2026-11-09 10:00:05',
        Amount: '5.00',
      }),
    )
    await store.answerPart(later.id, NO_POCKET, { account_id: HOLIDAY })
    const line = store.review!.lines[0]!
    expect(line.guess?.other_account.value).toBeNull()
    expect(line.proposal).toMatchObject({
      action: 'create',
      input: { account_id__from: null, account_id__to: HOLIDAY },
    })
    expect((await store.importAllAsIs()).lines).toBe(1)
    expect(await balances()).toEqual([-4500, 4990])
  })

  it("MATCH-12.17 completing a pending row whose line made the transfer, the far side Holiday follows it while no Holiday line bounds it", async () => {
    // The pending line's rule names Holiday as the other account: the line made the transfer,
    // both of its sides from the line.
    await textRule('To EUR Rainy day', { other_account_id: HOLIDAY })
    await dropPending()
    await importOne('importAllAsIs')
    expect((await transactions()).map(shape)).toEqual([TYPED])

    await dropCompleted()
    expect(shown()).toEqual([['completes', 'complete', 'rainy']])
    expect((await importOne('importAllAsIs')).lines).toBe(1)

    expect((await transactions()).map(shape)).toEqual([
      ['holiday', 'rainy', 4990, 4990, [[null, 4990, 4990]]],
    ])
    expect(await balances()).toEqual([-4990, 4990])
  })

  it('MATCH-12.17 a line of the review that already holds the same key on Rainy day keeps that record: the completing line stays on its own account (a known limit)', async () => {
    await holidayRule()
    await typedTransfer()
    await dropPending()
    await importOne()

    // Beside the completed line, a twin naming Rainy day at the same seconds and amount.
    const file = await dropFile(
      'rainy-done.csv',
      row(DEPOSIT_DONE),
      row({ ...DEPOSIT_DONE, Description: 'To EUR Rainy day' }),
    )
    await store.answerPart(file.id, RAINY_PART, { account_id: RAINY })
    await store.answerPart(file.id, NO_POCKET, { account_id: HOLIDAY })
    expect((await importOne('importAllAsIs')).lines).toBe(1)

    // Two lines never share one record: the twin is still offered, not taken as seen before.
    expect(await records()).toEqual([
      'holiday Deposit done joined row',
      'rainy Deposit pending replaced row',
    ])
    const twin = store.review!.lines.find((l) => l.ref === `${file.id}:1`)!
    expect([twin.group, twin.proposal?.action]).toEqual(['waits', 'create'])
  })

  it('MATCH-12.18 a line naming another pocket at the completed line\'s seconds and amount is its own, never seen through that record', async () => {
    await holidayRule()
    await typedTransfer()
    await dropPending()
    await importOne()
    await dropCompleted()
    await importOne('importAllAsIs')

    const file = await dropFile(
      'holiday-pocket.csv',
      row({ ...DEPOSIT_DONE, Description: 'To EUR Holiday' }),
    )
    await store.answerPart(file.id, 'revolut-csv|Deposit|EUR|Holiday', { account_id: HOLIDAY })
    const line = store.review!.lines[0]!
    expect([line.group === 'seen', line.proposal?.action, name(line.account_id)]).toEqual([
      false,
      'create',
      'holiday',
    ])
  })

  it('MATCH-12.20 a later export whose lines naming no pocket overlap earlier Imports only by the completed line is not answered Rainy day: its new line goes nowhere until the user answers, then to Holiday', async () => {
    await holidayRule()
    await textRule('Gross interest', { category_id: HOUSEHOLD })
    await typedTransfer()
    await dropPending()
    await importOne()
    await dropCompleted()
    await dropHoliday()
    await importOne('importAllAsIs')
    expect(await balances()).toEqual([-5010, 4990])

    // A later export of the pocket alone: the completed line again, and a new line naming no
    // pocket. Its part is not answered by hand.
    const later = await dropFile(
      'rainy-later.csv',
      row(DEPOSIT_DONE),
      row({
        ...DEPOSIT_DONE,
        Description: 'Gross interest',
        'Started Date': '2026-11-10 03:00:00',
        'Completed Date': '2026-11-10 03:00:00',
        Amount: '1.00',
      }),
    )
    const partOf = () =>
      store.files.find((f) => f.id === later.id)!.parts.find((p) => p.key === NO_POCKET)!
    // The completed line recorded on Rainy day vouches for no account of this part.
    expect(partOf().ranked.find((r) => r.account_id === RAINY)!.score).toBe(0)
    expect(partOf().answer).toBeNull()
    await store.importAllAsIs()
    store.dismissResult()
    expect(await balances()).toEqual([-5010, 4990])

    await store.answerPart(later.id, NO_POCKET, { account_id: HOLIDAY })
    const lineAt = (n: number) => store.review!.lines.find((l) => l.ref === `${later.id}:${n}`)!
    expect(lineAt(0).group).toBe('seen')
    expect([lineAt(1).proposal?.action, name(lineAt(1).account_id)]).toEqual(['create', 'holiday'])
    expect((await store.importAllAsIs()).lines).toBe(1)
    expect(await balances()).toEqual([-4910, 4990])
  })

  it("MATCH-12.21 another account's line identical to a completion of an ordinary pending row is its own, never seen through that record", async () => {
    await textRule('Corner Shop', { category_id: GROCERIES })
    const card = (pending: boolean) =>
      row({
        Description: 'Corner Shop',
        'Started Date': '2026-11-07 12:00:00',
        'Completed Date': '2026-11-08 08:00:00',
        Amount: '-12.50',
        ...(pending ? unsettled : {}),
      })
    // Holiday's card payment, pending, then completed in a later Import.
    for (const [name, pending] of [
      ['holiday-pending.csv', true],
      ['holiday-done.csv', false],
    ] as const) {
      const file = await dropFile(name, card(pending))
      await store.answerPart(file.id, CURRENT, { account_id: HOLIDAY })
      expect((await importOne('importAllAsIs')).lines).toBe(1)
    }
    // Joint's export lists a payment at the same seconds and amount (its columns in another order).
    const columns = REVOLUT_CSV_HEADER.split(',').reverse()
    const jointLine = row(
      {
        Description: 'Corner Shop',
        'Started Date': '2026-11-07 12:00:00',
        'Completed Date': '2026-11-08 08:00:00',
        Amount: '-12.50',
      },
      columns,
    )
    const text = `${columns.join(',')}\n${jointLine}\n`
    await store.addFiles([new File([text], 'joint.csv', { type: 'text/csv' })])
    const joint = store.files.find((f) => f.name === 'joint.csv')!
    await store.answerPart(joint.id, CURRENT, { account_id: JOINT })
    expect(shown()).toEqual([['new', 'create', JOINT]])
    expect((await store.importAllAsIs()).lines).toBe(1)

    const [j] = await w.db.exec<{ v: number }>(
      'SELECT balance_value AS v FROM accounts WHERE id = ?',
      [JOINT],
    )
    expect(j!.v).toBe(-1250)
  })
})
