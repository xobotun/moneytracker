import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { SyncedSettingsRepository } from '@/db/repositories/SyncedSettingsRepository'
import { HOME_ZONE } from '@/db/SyncedSettingKey'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { useAccountsStore } from '@/stores/accounts'
import { useImportStore } from '@/stores/importReview'
import { useTagsStore } from '@/stores/tags'
import { useTransactionsStore } from '@/stores/transactions'
import { closeWorld, newWorld, type World } from './commitWorld'
import { csv, row } from './csvFixtures'
import { BERLIN, FEES, GROCERIES, HOLIDAY, HOUSEHOLD, INTEREST, REVOLUT } from './reviewFixtures'
import { fakePdfjs, page, row as pdfRow, type Column } from './runFixtures'
import { compareRuns, type PdfjsLike } from '../pdfText'
import type { ReviewLine, TextRun } from '../types'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

const mocks = vi.hoisted(() => ({
  saveFile: vi.fn<(file: File) => void>(),
  pdfjs: null as PdfjsLike | null,
}))
vi.mock('@/import/saveFile', () => ({ saveFile: mocks.saveFile }))
// A PDF is read by a fake pdf.js holding a made-up statement page (`extractRuns` runs for real over it).
vi.mock('@/import/pdfText', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/import/pdfText')>()
  return {
    ...actual,
    loadPdfjs: async () => {
      if (mocks.pdfjs === null) throw new Error('no pdf.js in this test')
      return mocks.pdfjs
    },
  }
})

// A made-up month of the personal account through the import store, over one in-memory app
// database and one in-memory staging database (Task 21). Every statement line is made up.

const CURRENT = 'revolut-csv|Current|EUR|'
const PDF_CURRENT = 'revolut-pdf|Current|EUR|'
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
  // The statements are read in Berlin and matched against rows typed at Berlin wall clocks.
  await new SyncedSettingsRepository(w.db).set(HOME_ZONE, BERLIN)
  mocks.saveFile.mockReset()
  mocks.pdfjs = null
  store = useImportStore()
  await store.load()
})

afterEach(async () => {
  for (const s of [store, useTransactionsStore(), useAccountsStore(), useTagsStore()]) s.$dispose()
  await new Promise((resolve) => setTimeout(resolve, 10))
  for (const key of Object.keys(held) as (keyof typeof held)[]) held[key] = null
  await closeWorld(w)
})

// ---------- the world ----------

async function textRule(text: string, category: ShortId): Promise<void> {
  const rule: ImportRuleInput = {
    source: null,
    account_id: null,
    pattern: { type: 'text', text, prefix: false, kind: null, sign: null },
    outcome: { category_id: category },
  }
  await w.db.transaction((tx) => w.rules.saveIn(tx, [rule], SEEDED))
}

function nextDay(wall: string): string {
  const d = new Date(`${wall.slice(0, 10)}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return `${d.toISOString().slice(0, 10)} ${wall.slice(11)}`
}

/** A completed card payment of Revolut's CSV, started at the Berlin wall clock `started`, completed a day later. */
const pay = (text: string, started: string, amount: string, over: Record<string, string> = {}) =>
  row({
    Description: text,
    'Started Date': started,
    'Completed Date': nextDay(started),
    Amount: amount,
    ...over,
  })

const fileOf = (name: string, text: string, type = 'text/csv') => new File([text], name, { type })
const pdfFile = (name: string) =>
  new File([new TextEncoder().encode(`%PDF-1.7\n${name}`)], name, { type: 'application/pdf' })

/** Drops a CSV and answers its Current part: Revolut EUR. */
async function dropCsv(name: string, ...rows: string[]) {
  await store.addFiles([fileOf(name, csv(...rows))])
  const file = store.files.find((f) => f.name === name)!
  await store.answerPart(file.id, CURRENT, { account_id: REVOLUT })
  return store.files.find((f) => f.id === file.id)!
}

const refOf = (file: { id: string }, position: number) => `${file.id}:${position}`

function lineOf(ref: string): ReviewLine {
  const line = store.review!.lines.find((l) => l.ref === ref || l.refs.includes(ref))
  if (!line) throw new Error(`no review line holds ${ref}`)
  return line
}

function myRow(
  cents: number,
  wall: string,
  over: Partial<TransactionCreateInput> = {},
): Promise<Transaction> {
  const amount = moneyAmount(Math.abs(cents), 2, 'EUR')
  return w.transactions.create({
    account_id__from: REVOLUT,
    account_id__to: null,
    amount__from: amount,
    amount__to: amount,
    transaction_at: momentFromWallSeconds(wall.slice(0, 10), wall.slice(11), BERLIN),
    transaction_at_source: 'typed',
    date_override: null,
    tags: [],
    categories: [{ category_id: GROCERIES, amount__from: amount, amount__to: amount }],
    location_lat: null,
    location_lon: null,
    location_id: null,
    ...over,
  })
}

/** Pavel's opening money: an income of 1000.00 on Dec 31, so the statement's balances agree with the app's. */
async function opening(): Promise<void> {
  const money = moneyAmount(100000, 2, 'EUR')
  await myRow(100000, '2025-12-31 12:00:00', {
    account_id__from: null,
    account_id__to: REVOLUT,
    categories: [{ category_id: INTEREST, amount__from: money, amount__to: money }],
  })
}

const allTransactions = () => w.transactions.listForImport([REVOLUT, HOLIDAY], '2000-01-01')
const allLines = () =>
  w.lines.inPeriod([REVOLUT, HOLIDAY], new Date('2000-01-01'), new Date('2100-01-01'))

/** A small run under `column`, level with the sub-line `beside` (the amounts a statement prints next to a sub-line). */
function small(runs: TextRun[], beside: string, text: string, x = 380): TextRun[] {
  const line = runs.find((r) => r.text === beside)
  if (!line) throw new Error(`No sub-line "${beside}"`)
  return [...runs, { page: line.page, x, y: line.y, size: 7, width: text.length * 3.5, text }].sort(
    compareRuns,
  )
}

function accountPage(rows: Parameters<typeof page>[1]): TextRun[] {
  const run = (text: string, x: number, y: number, size: number): TextRun => ({
    page: 1,
    x,
    y,
    size,
    width: text.length * size * 0.5,
    text,
  })
  return [
    ...page(1, rows),
    run('Revolut Bank UAB', 365, 760, 8),
    run('Account transactions from January 1, 2026 to January 31, 2026', 40, 725, 12),
  ].sort(compareRuns)
}

// ---------- the month ----------

/** The month's CSV rows: Lidl (the typed row's payment), Rewe, and Lidl at a weekend fee. */
const MONTH = [
  pay('Lidl', '2026-01-02 18:41:07', '-12.34', { Balance: '987.66' }),
  pay('Rewe', '2026-01-03 10:00:00', '-23.50', { Balance: '964.16' }),
  pay('Lidl', '2026-01-05 10:00:00', '-7.00', { Fee: '0.15', Balance: '957.01' }),
]

/** Drops the account PDF holding `rows` (made-up bytes named `name`) and answers its Current part. */
async function dropPdf(
  name: string,
  rows: Parameters<typeof page>[1],
  amend = (r: TextRun[]) => r,
) {
  mocks.pdfjs = fakePdfjs([amend(accountPage(rows))])
  await store.addFiles([pdfFile(name)])
  const file = store.files.find((f) => f.name === name)!
  await store.answerPart(file.id, PDF_CURRENT, { account_id: REVOLUT })
  return store.files.find((f) => f.id === file.id)!
}

const lidl = (date: string, out: string, balance: string, sub: string[] = []) =>
  pdfRow(date, 'Lidl', { out, balance, sub: ['Card: ******1234', ...sub] })

/** The month's PDF: each payment on its completed day, a weekend fee shown as a sub-line, amounts as debited. */
const MONTH_PDF = [
  lidl('Jan 3, 2026', '€12.34', '€987.66'),
  pdfRow('Jan 4, 2026', 'Rewe', { out: '€23.50', balance: '€964.16', sub: ['Card: ******1234'] }),
  lidl('Jan 6, 2026', '€7.15', '€957.01', ['Fee: €0.15']),
]

describe('import end to end', () => {
  async function rules() {
    await textRule('Lidl', GROCERIES)
    await textRule('Rewe', GROCERIES)
    await opening()
  }

  it('a month goes in with its typed row added to', async () => {
    await rules()
    const typed = await myRow(1234, '2026-01-02 18:41:00')
    await store.load()
    const file = await dropCsv('jan.csv', ...MONTH)
    // The weekend fee needs its category once; Pavel names it.
    expect(lineOf(refOf(file, 2))).toMatchObject({ group: 'waits', missing: ['fee_category'] })
    await store.answerPrompt({ kind: 'fee' }, FEES)
    const groups = (g: string) => store.review!.lines.filter((l) => l.group === g).map((l) => l.ref)
    expect(groups('adds')).toEqual([refOf(file, 0)])
    expect(groups('new').sort()).toEqual([refOf(file, 1), refOf(file, 2)])
    expect(store.review!.lines.every((l) => l.ticked)).toBe(true)

    const result = await store.importSelected()

    expect(result).toMatchObject({
      lines: 3,
      files: 1,
      created: 2,
      added: 1,
      pairs: 0,
      still_waiting: 0,
    })
    // The typed row keeps its amount and categories, and gains what the bank wrote.
    const after = (await w.transactions.findById(typed.id))!
    expect(after.amount__from).toEqual(moneyAmount(1234, 2, 'EUR'))
    expect(after.categories.map((c) => c.category_id)).toEqual([GROCERIES])
    expect(after.description__auto).toMatchObject({ text: 'Lidl', source: 'Revolut CSV' })
    expect(after.transaction_at.local).toBe('2026-01-02T18:41:07.000+01:00')
    // Two rows made, plus the opening and the typed one.
    expect(await allTransactions()).toHaveLength(4)
    // Two lines made rows (`imported`); the one that added to the typed row is `joined` to it.
    expect((await allLines()).map((l) => l.state).sort()).toEqual([
      'imported',
      'imported',
      'joined',
    ])
    // The week-end payment: its price and its fee as two parts.
    const weekend = (await allTransactions()).find((t) => t.categories.length === 2)!
    expect(weekend.categories.map((c) => c.category_id).sort()).toEqual([FEES, GROCERIES].sort())
    // The app's balance is the statement's last one.
    expect(result.after).toEqual([
      expect.objectContaining({
        app: moneyAmount(95701, 2, 'EUR'),
        statement: moneyAmount(95701, 2, 'EUR'),
        waiting: [],
      }),
    ])
    const [account] = await w.db.exec<{ balance_value: number }>(
      'SELECT balance_value FROM accounts WHERE id = ?',
      [REVOLUT],
    )
    expect(account!.balance_value).toBe(95701)
  })

  it('importing an overlapping export adds nothing it already had', async () => {
    await rules()
    await store.load()
    // Two equal payments in one second (twins) are two lines; the first export holds both.
    const twin = (balance: string) =>
      pay('Lidl', '2026-01-04 12:00:00', '-5.00', { Balance: balance })
    await dropCsv('jan.csv', MONTH[0]!, twin('982.66'), twin('977.66'))
    await store.importSelected()
    store.dismissResult()
    const before = await allTransactions()
    expect(before).toHaveLength(4)
    const linesBefore = await allLines()
    expect(linesBefore).toHaveLength(3)

    // A later export of the same account: the same three lines (the twins both again) and one more payment.
    const later = pay('Rewe', '2026-01-08 09:00:00', '-5.00', { Balance: '972.66' })
    const file = await dropCsv('jan-later.csv', MONTH[0]!, twin('982.66'), twin('977.66'), later)
    expect(store.review!.lines.map((l) => [l.ref, l.group]).sort()).toEqual(
      [
        [refOf(file, 0), 'seen'],
        [refOf(file, 1), 'seen'],
        [refOf(file, 2), 'seen'],
        [refOf(file, 3), 'new'],
      ].sort(),
    )
    const result = await store.importSelected()

    // Only the new payment is made: neither twin is made again, and neither is dropped as a duplicate.
    expect(result).toMatchObject({ created: 1, added: 0, completed: 0 })
    expect(await allTransactions()).toHaveLength(5)
    expect(await allLines()).toHaveLength(4)
    // The rows it already had are as they were.
    const kept = await allTransactions()
    for (const t of before) expect(kept.find((k) => k.id === t.id)).toEqual(t)
  })

  /** The month's PDF with a payment abroad: Grocer's 20.20 EUR was 8,000.00 AMD. */
  const RATE = 'Revolut Rate €1.00 = 400.00 AMD (ECB rate* €1.00 = 402.00 AMD)'
  const abroadPdf = pdfRow('Jan 8, 2026', 'Grocer', {
    out: '€20.20',
    balance: '€936.81',
    sub: ['Fee: €0.20', RATE, 'Card: ******1234'],
  })
  // The PDF prints the paid amounts beside the sub-lines (the euros after the fee, the original amount).
  const paidAmounts = (runs: TextRun[]) =>
    small(small(runs, 'Fee: €0.20', '€20.00'), RATE, '8,000.00 AMD')
  const abroadCsv = pay('Grocer', '2026-01-07 12:00:00', '-20.00', {
    Fee: '0.20',
    Balance: '936.81',
  })

  it('a PDF imported after its CSV adds nothing and brings the paid amounts', async () => {
    await rules()
    await textRule('Grocer', GROCERIES)
    await store.load()
    await dropCsv('jan.csv', ...MONTH, abroadCsv)
    await store.answerPrompt({ kind: 'fee' }, FEES)
    await store.importSelected()
    store.dismissResult()
    const before = await allTransactions()
    const grocer = before.find((t) => t.description__auto?.text === 'Grocer')!
    expect(grocer.amount__to).toEqual(moneyAmount(2020, 2, 'EUR'))

    const pdf = await dropPdf('jan.pdf', [...MONTH_PDF, abroadPdf], paidAmounts)
    // Every line of the PDF is one the CSV recorded: seen before, and added to its row.
    expect(store.review!.lines.map((l) => [l.group, l.proposal?.action])).toEqual(
      Array(4).fill(['seen', 'add']),
    )
    const result = await store.importSelected()

    expect(result).toMatchObject({ lines: 4, files: 1, created: 0, added: 4, completed: 0 })
    const after = await allTransactions()
    expect(after).toHaveLength(before.length)
    // Nothing but the paid amount moved: the euros debited, the categories and the times are the CSV's.
    const paid = after.find((t) => t.id === grocer.id)!
    expect(paid.amount__to).toEqual(moneyAmount(800000, 2, 'AMD'))
    expect(paid.description__auto).toMatchObject({ paid: '8000.00 AMD', rate: expect.any(String) })
    for (const t of before) {
      const same = after.find((a) => a.id === t.id)!
      expect(same.amount__from).toEqual(t.amount__from)
      expect(same.categories.map((c) => [c.category_id, c.amount__from])).toEqual(
        t.categories.map((c) => [c.category_id, c.amount__from]),
      )
      expect(same.transaction_at.local).toBe(t.transaction_at.local)
    }
    // Each PDF line is recorded as a row of its own pointing at the same transaction.
    const lines = await allLines()
    expect(lines.filter((l) => l.state === 'joined')).toHaveLength(4)
    expect(
      lines
        .filter((l) => l.source === 'revolut-pdf')
        .map((l) => l.transaction_id)
        .sort(),
    ).toEqual(
      lines
        .filter((l) => l.source === 'revolut-csv')
        .map((l) => l.transaction_id)
        .sort(),
    )
    expect(pdf.name).toBe('jan.pdf')
  })

  it('a CSV imported after its PDF adds nothing and brings the times', async () => {
    await rules()
    await textRule('Grocer', GROCERIES)
    await store.load()
    await dropPdf('jan.pdf', [...MONTH_PDF, abroadPdf], paidAmounts)
    await store.answerPrompt({ kind: 'fee' }, FEES)
    await store.importSelected()
    store.dismissResult()
    const before = await allTransactions()
    // The PDF knows only the booking day: each row sits at noon of it, from the bank.
    const noons = before
      .filter((t) => t.description__auto !== null)
      .map((t) => t.transaction_at.local)
    expect(noons.sort()).toEqual([
      '2026-01-03T12:00:00.000+01:00',
      '2026-01-04T12:00:00.000+01:00',
      '2026-01-06T12:00:00.000+01:00',
      '2026-01-08T12:00:00.000+01:00',
    ])

    await dropCsv('jan.csv', ...MONTH, abroadCsv)
    expect(store.review!.lines.map((l) => [l.group, l.proposal?.action])).toEqual(
      Array(4).fill(['seen', 'add']),
    )
    const result = await store.importSelected()

    expect(result).toMatchObject({ lines: 4, created: 0, added: 4 })
    const after = await allTransactions()
    expect(after).toHaveLength(before.length)
    expect(
      after
        .filter((t) => t.description__auto !== null)
        .map((t) => t.transaction_at.local)
        .sort(),
    ).toEqual([
      '2026-01-02T18:41:07.000+01:00',
      '2026-01-03T10:00:00.000+01:00',
      '2026-01-05T10:00:00.000+01:00',
      '2026-01-07T12:00:00.000+01:00',
    ])
    // The amounts the PDF brought stay.
    expect(after.find((t) => t.description__auto?.text === 'Grocer')!.amount__to).toEqual(
      moneyAmount(800000, 2, 'AMD'),
    )
    for (const t of before) {
      const same = after.find((a) => a.id === t.id)!
      expect(same.amount__from).toEqual(t.amount__from)
      expect(same.categories).toEqual(t.categories)
    }
  })

  // ---------- the savings statement ----------

  const SAVINGS_COLUMNS: readonly Column[] = [
    { name: 'Date', x: 40 },
    { name: 'Description', x: 110 },
    { name: 'Gross interest', x: 300 },
    { name: 'Money in', x: 380 },
    { name: 'Money out', x: 450 },
    { name: 'Balance', x: 520 },
  ]

  /** One pocket's savings statement: the title and bank name the format is told by, then its rows. */
  const savingsPdf = (rows: Parameters<typeof page>[1]): TextRun[] =>
    [
      ...page(1, rows, SAVINGS_COLUMNS),
      { page: 1, x: 360, y: 759, size: 22, width: 188, text: 'Savings Statement' },
      { page: 1, x: 48, y: 40, size: 9, width: 240, text: '© 2026 Revolut Bank UAB' },
    ].sort(compareRuns)

  /** Lines of the Deposit product: one naming the pocket Holiday, one naming none (a Revolut Pay purchase from it). */
  const deposit = (
    text: string,
    started: string,
    amount: string,
    over: Record<string, string> = {},
  ) => pay(text, started, amount, { Type: 'Transfer', Product: 'Deposit', ...over })

  it('a savings statement assigns the line naming no pocket', async () => {
    // An expense needs a category (MTKR-291): the text gives the withdrawal one.
    await textRule('RevPayment supporting withdrawal', HOUSEHOLD)
    await store.load()
    await store.addFiles([
      fileOf(
        'jan.csv',
        csv(
          pay('Lidl', '2026-01-02 18:41:07', '-12.34', { Balance: '987.66' }),
          deposit('To EUR Holiday', '2026-01-04 09:00:00', '50.00', { Balance: '50.00' }),
          deposit('RevPayment supporting withdrawal', '2026-01-07 09:30:00', '-12.00', {
            Balance: '38.00',
          }),
        ),
      ),
    ])
    const csvFile = store.files[0]!
    await store.answerPart(csvFile.id, CURRENT, { account_id: REVOLUT })
    await store.answerPart(csvFile.id, 'revolut-csv|Deposit|EUR|Holiday', { account_id: HOLIDAY })
    const nameless = refOf(csvFile, 2)
    // Alone, the line waits: no pocket is named.
    expect(lineOf(nameless)).toMatchObject({
      group: 'waits',
      reason: 'no_pocket',
      account_id: null,
    })

    mocks.pdfjs = fakePdfjs([
      savingsPdf([
        pdfRow('Jan 4, 2026', 'Deposit to "Holiday"', { in: '€50.00', balance: '€50.00' }),
        pdfRow('Jan 7, 2026', 'Withdrawal from "Holiday"', { out: '€12.00', balance: '€38.00' }),
      ]),
    ])
    await store.addFiles([pdfFile('holiday-savings.pdf')])
    const savings = store.files.find((f) => f.name === 'holiday-savings.pdf')!
    expect(savings.format).toBe('revolut-savings-pdf')
    await store.answerPart(savings.id, 'revolut-savings-pdf|Deposit|EUR|Holiday', {
      account_id: HOLIDAY,
    })

    // The statement's withdrawal is that line: it is Holiday's, and the savings line is no row of its own.
    const assigned = lineOf(nameless)
    expect(assigned.account_id).toBe(HOLIDAY)
    expect(assigned.reason).not.toBe('no_pocket')
    expect(assigned.merged).toEqual([refOf(savings, 1)])
    expect(store.review!.lines.filter((l) => l.ref === refOf(savings, 1))).toEqual([])

    // It goes in under Holiday, in the category its text gives.
    await store.setTicked([nameless], true)
    const result = await store.importSelected()
    expect(result.created).toBe(1)
    const recorded = (await allLines()).filter((l) => l.account_id === HOLIDAY)
    // The statement's own line goes in with it: it is no longer staged, nor a row of its own.
    expect(store.staged.map((x) => x.ref)).not.toContain(refOf(savings, 1))
    expect(recorded.map((l) => [l.source, l.state])).toEqual([['revolut-csv', 'imported']])
    const made = (await allTransactions()).find((t) => t.id === recorded[0]!.transaction_id)!
    expect([made.account_id__from, made.amount__from]).toEqual([
      HOLIDAY,
      moneyAmount(1200, 2, 'EUR'),
    ])
  })

  it('a savings statement dropped again alone after its CSV is seen through the bridge and creates nothing', async () => {
    await rules()
    await dropWholeMonth()
    await store.importSelected()
    store.dismissResult()
    const transactions = await allTransactions()
    const lines = await allLines()
    const balance = async () =>
      (
        await w.db.exec<{ balance_value: number }>(
          'SELECT balance_value FROM accounts WHERE id = ?',
          [HOLIDAY],
        )
      )[0]!.balance_value
    const before = await balance()

    // The same statement under another name (other bytes, so it is not "already dropped").
    mocks.pdfjs = fakePdfjs([
      savingsPdf([
        pdfRow('Jan 4, 2026', 'Deposit to "Holiday"', { in: '€50.00', balance: '€50.00' }),
        pdfRow('Jan 7, 2026', 'Withdrawal from "Holiday"', { out: '€12.00', balance: '€38.00' }),
      ]),
    ])
    expect((await store.addFiles([pdfFile('holiday-savings-again.pdf')])).added).toEqual([
      'holiday-savings-again.pdf',
    ])
    const again = store.files.find((f) => f.name === 'holiday-savings-again.pdf')!
    await store.answerPart(again.id, 'revolut-savings-pdf|Deposit|EUR|Holiday', {
      account_id: HOLIDAY,
    })
    expect(store.review!.lines.map((l) => [l.group, l.proposal?.action])).toEqual([
      ['seen', 'add'],
      ['seen', 'add'],
    ])

    const result = await store.importSelected()

    expect(result.created).toBe(0)
    expect(await allTransactions()).toHaveLength(transactions.length)
    expect((await allTransactions()).map((t) => [t.id, t.amount__from])).toEqual(
      transactions.map((t) => [t.id, t.amount__from]),
    )
    expect(await balance()).toBe(before)
    // The statement's lines are rows of their own on the CSV's transactions.
    const recorded = (await allLines()).filter((l) => l.source === 'revolut-savings-pdf')
    expect(recorded).toHaveLength(2)
    expect(recorded.every((l) => l.state === 'joined')).toBe(true)
    expect((await allLines()).length).toBe(lines.length + 2)
  })

  // ---------- a pocket's move imported in two Imports (MTKR-347) ----------

  const accountBalance = async (id: ShortId) =>
    (
      await w.db.exec<{ balance_value: number }>(
        'SELECT balance_value FROM accounts WHERE id = ?',
        [id],
      )
    )[0]!.balance_value

  /** The pocket's savings statement of one deposit of 50.00 on Jan 4, dropped and answered. */
  async function dropSavings(name: string) {
    mocks.pdfjs = fakePdfjs([
      savingsPdf([pdfRow('Jan 4, 2026', 'Deposit to "Holiday"', { in: '€50.00', balance: '€50.00' })]),
    ])
    await store.addFiles([pdfFile(name)])
    const file = store.files.find((f) => f.name === name)!
    await store.answerPart(file.id, 'revolut-savings-pdf|Deposit|EUR|Holiday', {
      account_id: HOLIDAY,
    })
    return store.files.find((f) => f.id === file.id)!
  }

  /** The account CSV's one line: 50.00 into the pocket, a Current transfer naming it. */
  const toHoliday = () =>
    pay('To Holiday', '2026-01-04 09:00:00', '-50.00', {
      Type: 'Transfer',
      'Completed Date': '2026-01-04 09:00:00',
      Balance: '950.00',
    })

  it('MATCH-08.11 a pocket move whose Current line was imported first takes the savings statement of a later Import as its other side, and Undo puts the first row back', async () => {
    await opening()
    await textRule('To Holiday', HOUSEHOLD)
    await store.load()
    const current = await dropCsv('current.csv', toHoliday())
    await store.setTicked([refOf(current, 0)], true)
    await store.importSelected()
    store.dismissResult()
    await store.discard()
    const [first] = (await allTransactions()).filter((t) => t.description__auto !== null)
    expect([first!.account_id__from, first!.account_id__to]).toEqual([REVOLUT, null])
    const before = (await w.transactions.findById(first!.id))!
    expect(await accountBalance(REVOLUT)).toBe(95000)
    expect(await accountBalance(HOLIDAY)).toBe(0)

    const savings = await dropSavings('holiday-savings.pdf')
    expect(lineOf(refOf(savings, 0))).toMatchObject({
      group: 'waits',
      reason: 'lone_leg',
      preselected: { kind: 'link_transfer', transaction_id: first!.id },
    })
    await store.setTicked([refOf(savings, 0)], true)
    const result = await store.importSelected()
    expect(result.created).toBe(0)

    // One transfer, not a row of the pocket beside the expense; every balance as the bank says.
    const rows = (await allTransactions()).filter((t) => t.deleted_at_utc === null)
    expect(rows).toHaveLength(2) // the opening money and the move
    const moved = rows.find((t) => t.id === first!.id)!
    expect([moved.account_id__from, moved.account_id__to]).toEqual([REVOLUT, HOLIDAY])
    expect(moved.amount__to).toEqual(moneyAmount(5000, 2, 'EUR'))
    expect(await accountBalance(REVOLUT)).toBe(95000)
    expect(await accountBalance(HOLIDAY)).toBe(5000)

    await store.undoLast(result.stamp)
    const back = (await w.transactions.findById(first!.id))!
    expect([back.account_id__from, back.account_id__to]).toEqual([REVOLUT, null])
    expect(back.amount__to).toEqual(before.amount__to)
    expect(back.categories).toEqual(before.categories)
    expect(back.transaction_at).toEqual(before.transaction_at)
    expect(await accountBalance(REVOLUT)).toBe(95000)
    expect(await accountBalance(HOLIDAY)).toBe(0)
  })

  it("MATCH-08.11 a pocket move whose savings statement was imported first takes the Current line of a later Import as its other side, at the Current line's time, and Undo puts the first row back", async () => {
    await opening()
    await textRule('Deposit to "Holiday"', INTEREST)
    await store.load()
    const savings = await dropSavings('holiday-savings.pdf')
    await store.setTicked([refOf(savings, 0)], true)
    await store.importSelected()
    store.dismissResult()
    await store.discard()
    const [first] = (await allTransactions()).filter((t) => t.description__auto !== null)
    expect([first!.account_id__from, first!.account_id__to]).toEqual([null, HOLIDAY])
    expect(first!.transaction_at_source).toBe('date')
    const before = (await w.transactions.findById(first!.id))!
    expect(await accountBalance(HOLIDAY)).toBe(5000)
    expect(await accountBalance(REVOLUT)).toBe(100000)

    const current = await dropCsv('current.csv', toHoliday())
    expect(lineOf(refOf(current, 0))).toMatchObject({
      group: 'waits',
      reason: 'lone_leg',
      preselected: { kind: 'link_transfer', transaction_id: first!.id },
    })
    await store.setTicked([refOf(current, 0)], true)
    const result = await store.importSelected()
    expect(result.created).toBe(0)

    const rows = (await allTransactions()).filter((t) => t.deleted_at_utc === null)
    expect(rows).toHaveLength(2) // the opening money and the move
    const moved = rows.find((t) => t.id === first!.id)!
    expect([moved.account_id__from, moved.account_id__to]).toEqual([REVOLUT, HOLIDAY])
    expect(moved.amount__from).toEqual(moneyAmount(5000, 2, 'EUR'))
    expect(moved.transaction_at).toEqual(momentFromWallSeconds('2026-01-04', '09:00:00', BERLIN))
    expect(moved.transaction_at_source).toBe('bank')
    expect(await accountBalance(REVOLUT)).toBe(95000)
    expect(await accountBalance(HOLIDAY)).toBe(5000)

    await store.undoLast(result.stamp)
    const back = (await w.transactions.findById(first!.id))!
    expect([back.account_id__from, back.account_id__to]).toEqual([null, HOLIDAY])
    expect(back.amount__from).toEqual(before.amount__from)
    expect(back.transaction_at).toEqual(before.transaction_at)
    expect(back.transaction_at_source).toBe('date')
    expect(back.categories).toEqual(before.categories)
    expect(await accountBalance(REVOLUT)).toBe(100000)
    expect(await accountBalance(HOLIDAY)).toBe(5000)
  })

  // ---------- a ride in three lines, a pending line ----------

  it('three taxi lines combined go in as one ride', async () => {
    await textRule('Yandex Taxi', HOUSEHOLD)
    await store.load()
    const file = await dropCsv(
      'jan.csv',
      pay('Yandex Taxi', '2026-01-02 18:00:00', '-20.00', { Balance: '980.00' }),
      pay('Yandex Taxi', '2026-01-02 18:05:00', '-15.00', { Balance: '965.00' }),
      pay('Yandex Taxi', '2026-01-02 18:09:00', '-20.00', { Balance: '945.00' }),
    )
    const refs = [0, 1, 2].map((i) => refOf(file, i))
    expect(store.review!.lines.map((l) => l.group)).toEqual(['new', 'new', 'new'])
    await store.combine(refs)
    expect(store.review!.lines).toHaveLength(1)

    const result = await store.importSelected()

    // One transaction of the three together, three lines recorded on it: Pavel's "one entry, one transaction" kept by his choice.
    expect(result).toMatchObject({ lines: 3, created: 1 })
    const [ride, ...none] = await allTransactions()
    expect(none).toEqual([])
    expect(ride!.amount__from).toEqual(moneyAmount(5500, 2, 'EUR'))
    expect(ride!.categories).toEqual([
      expect.objectContaining({
        category_id: HOUSEHOLD,
        amount__from: moneyAmount(5500, 2, 'EUR'),
      }),
    ])
    const lines = await allLines()
    expect(lines).toHaveLength(3)
    expect(lines.every((l) => l.transaction_id === ride!.id)).toBe(true)
    expect(lines.map((l) => l.occurrence)).toEqual([1, 1, 1])
    // A later export holding the same three lines and a fourth: the three are seen, only the fourth is new.
    const again = await dropCsv(
      'jan-again.csv',
      pay('Yandex Taxi', '2026-01-02 18:00:00', '-20.00', { Balance: '980.00' }),
      pay('Yandex Taxi', '2026-01-02 18:05:00', '-15.00', { Balance: '965.00' }),
      pay('Yandex Taxi', '2026-01-02 18:09:00', '-20.00', { Balance: '945.00' }),
      pay('Yandex Taxi', '2026-01-02 20:00:00', '-9.00', { Balance: '936.00' }),
    )
    store.dismissResult()
    expect(Object.fromEntries(store.review!.lines.map((l) => [l.ref, l.group]))).toEqual({
      [refOf(again, 0)]: 'seen',
      [refOf(again, 1)]: 'seen',
      [refOf(again, 2)]: 'seen',
      [refOf(again, 3)]: 'new',
    })
  })

  it('a pending line is updated by its completed line', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropCsv(
      'pending.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34', {
        State: 'PENDING',
        'Completed Date': '',
        Balance: '',
      }),
    )
    await store.importSelected()
    store.dismissResult()
    const [pendingRow] = await allTransactions()
    const [pendingLine] = await allLines()
    expect(pendingLine).toMatchObject({ state: 'pending', transaction_id: pendingRow!.id })

    // The export a few days later holds the payment completed, with a new fee on it.
    const done = await dropCsv(
      'done.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34', { Fee: '0.00', Balance: '987.66' }),
    )
    expect(lineOf(refOf(done, 0)).proposal).toMatchObject({
      action: 'complete',
      transaction_id: pendingRow!.id,
    })
    const result = await store.importSelected()

    expect(result).toMatchObject({ lines: 1, created: 0, completed: 1 })
    const rows = await allTransactions()
    expect(rows.map((t) => t.id)).toEqual([pendingRow!.id])
    expect(rows[0]!.description__auto).toMatchObject({ completed: '2026-01-03 18:41:07' })
    expect(rows[0]!.amount__from).toEqual(pendingRow!.amount__from)
    const lines = await allLines()
    expect(lines.map((l) => l.state).sort()).toEqual(['imported', 'replaced'])
    const replaced = lines.find((l) => l.state === 'replaced')!
    const completed = lines.find((l) => l.state === 'imported')!
    expect(replaced.replaced_by).toBe(completed.id)
    expect([replaced.transaction_id, completed.transaction_id]).toEqual([
      pendingRow!.id,
      pendingRow!.id,
    ])
  })

  // ---------- the whole month: the CSV, its PDF and one pocket's savings statement ----------

  /**
   * The month's three files dropped and answered (after `rules()`), with a typed row for the first payment: the
   * CSV (the three payments, a deposit into Holiday and a withdrawal naming no pocket), its
   * account PDF and Holiday's savings statement.
   */
  async function dropWholeMonth() {
    const typed = await myRow(1234, '2026-01-02 18:41:00')
    await store.load()
    const text = csv(
      ...MONTH,
      deposit('To EUR Holiday', '2026-01-04 09:00:00', '50.00', { Balance: '50.00' }),
      deposit('RevPayment supporting withdrawal', '2026-01-07 09:30:00', '-12.00', {
        Balance: '38.00',
      }),
    )
    await store.addFiles([fileOf('jan.csv', text)])
    const csvFile = store.files.find((f) => f.name === 'jan.csv')!
    await store.answerPart(csvFile.id, CURRENT, { account_id: REVOLUT })
    await store.answerPart(csvFile.id, 'revolut-csv|Deposit|EUR|Holiday', { account_id: HOLIDAY })
    await store.answerPrompt({ kind: 'fee' }, FEES)
    const pdf = await dropPdf('jan.pdf', MONTH_PDF)
    mocks.pdfjs = fakePdfjs([
      savingsPdf([
        pdfRow('Jan 4, 2026', 'Deposit to "Holiday"', { in: '€50.00', balance: '€50.00' }),
        pdfRow('Jan 7, 2026', 'Withdrawal from "Holiday"', { out: '€12.00', balance: '€38.00' }),
      ]),
    ])
    await store.addFiles([pdfFile('holiday-savings.pdf')])
    const savings = store.files.find((f) => f.name === 'holiday-savings.pdf')!
    await store.answerPart(savings.id, 'revolut-savings-pdf|Deposit|EUR|Holiday', {
      account_id: HOLIDAY,
    })
    // The deposits are an income and an expense of Holiday: their texts give each a category.
    await textRule('To EUR Holiday', INTEREST)
    await textRule('RevPayment supporting withdrawal', HOUSEHOLD)
    await store.load()
    await store.setTicked(
      store.review!.lines.map((l) => l.ref),
      true,
    )
    return { typed, csvFile, pdf, savings, text }
  }

  it('a file is still listed and downloadable after Import', async () => {
    await rules()
    const { csvFile, pdf, savings, text } = await dropWholeMonth()
    const bytes = new Map<string, Uint8Array>([
      ['jan.csv', new TextEncoder().encode(text)],
      ['jan.pdf', new TextEncoder().encode('%PDF-1.7\njan.pdf')],
      ['holiday-savings.pdf', new TextEncoder().encode('%PDF-1.7\nholiday-savings.pdf')],
    ])
    const result = await store.importSelected()
    expect(result.files).toBe(3)
    store.dismissResult()
    expect(store.phase).toBe('empty')
    expect(store.files).toEqual([])

    expect(
      store.deviceFiles.map((f) => [f.id, f.name, f.format, f.period, f.waiting]).sort(),
    ).toEqual(
      [
        [csvFile.id, 'jan.csv', 'revolut-csv', { from: '2026-01-02', to: '2026-01-08' }, 0],
        [pdf.id, 'jan.pdf', 'revolut-pdf', { from: '2026-01-01', to: '2026-01-31' }, 0],
        [
          savings.id,
          'holiday-savings.pdf',
          'revolut-savings-pdf',
          { from: '2026-01-04', to: '2026-01-07' },
          0,
        ],
      ].sort(),
    )
    for (const f of store.deviceFiles) expect(f.imported_at).toBeInstanceOf(Date)
    for (const [name, expected] of bytes) {
      const kept = store.deviceFiles.find((f) => f.name === name)!
      const file = await store.downloadFile(kept.id)
      expect(file.name).toBe(name)
      expect(Array.from(new Uint8Array(await file.arrayBuffer()))).toEqual(Array.from(expected))
    }
    expect(mocks.saveFile).toHaveBeenCalledTimes(3)
  })

  it('an undone import takes back its rows and lines, and leaves its log and the rules it stated', async () => {
    await rules()
    // An earlier Import left Rewe's payment pending: the month's completed line will replace it.
    await dropCsv(
      'pending.csv',
      pay('Rewe', '2026-01-03 10:00:00', '-23.50', {
        State: 'PENDING',
        'Completed Date': '',
        Balance: '',
      }),
    )
    await store.importSelected()
    store.dismissResult()
    await store.discard()
    const [pendingRow] = (await allTransactions()).filter((t) => t.description__auto !== null)
    const pendingLines = await allLines()
    expect(pendingLines.map((l) => l.state)).toEqual(['pending'])
    const balance = async () =>
      (
        await w.db.exec<{ balance_value: number }>(
          'SELECT balance_value FROM accounts WHERE id = ?',
          [REVOLUT],
        )
      )[0]!.balance_value

    const { typed } = await dropWholeMonth()
    const typedBefore = (await w.transactions.findById(typed.id))!
    const balanceBefore = await balance()
    const stagedRefs = store.staged.map((l) => l.ref).sort()
    const leftOf = async () =>
      (await w.stagingDb.exec<{ left_lines: string }>('SELECT left_lines FROM import_staged_files'))
        .flatMap((f) => JSON.parse(f.left_lines) as string[])
        .sort()
    const leftBefore = await leftOf()
    const result = await store.importSelected()
    expect(result.completed).toBe(1)
    expect(result.added).toBeGreaterThan(0)
    expect(result.created).toBeGreaterThan(0)
    const rulesAfterImport = await w.rules.list()
    expect(rulesAfterImport.some((r) => r.outcome.category_id === FEES)).toBe(true)
    expect(await allTransactions()).not.toHaveLength(3)
    // Its lines: the CSV's five (the PDF's and the savings lines left with theirs), beside the replaced pending one.
    const recordedIds = (await allLines())
      .map((l) => l.id)
      .filter((id) => id !== pendingLines[0]!.id)
    expect(recordedIds).toHaveLength(5)

    expect(await leftOf()).not.toEqual(leftBefore)

    await store.undoLast(result.stamp)

    // The rows are as they were: the typed row without what the bank wrote, the pending row pending.
    const left = await allTransactions()
    expect(left.map((t) => t.id).sort()).toEqual(
      [
        pendingRow!.id,
        typed.id,
        left.find((t) => t.description__auto === null && t.id !== typed.id)!.id,
      ].sort(),
    )
    const typedNow = (await w.transactions.findById(typed.id))!
    expect(typedNow.description__auto).toBeNull()
    expect(typedNow.transaction_at).toEqual(typedBefore.transaction_at)
    expect(typedNow.categories).toEqual(typedBefore.categories)
    const pendingNow = left.find((t) => t.id === pendingRow!.id)!
    expect(pendingNow.description__auto).toEqual(pendingRow!.description__auto)
    expect(pendingNow.transaction_at).toEqual(pendingRow!.transaction_at)
    expect(pendingNow.categories).toEqual(pendingRow!.categories)
    expect(await balance()).toBe(balanceBefore)
    // The lines: only the pending one is live again, as it was.
    const live = await allLines()
    expect(live.map((l) => [l.id, l.state, l.replaced_by])).toEqual([
      [pendingLines[0]!.id, 'pending', null],
    ])
    // The log stays: every line the Import recorded is forgotten, its newest decision marked undone.
    const log = await w.db.exec<{ id: string; decision: string }>(
      'SELECT id, decision FROM import_lines WHERE deleted_at_utc IS NOT NULL',
    )
    expect(log.map((r) => r.id).sort()).toEqual([...recordedIds].sort())
    for (const row of log) {
      const records = (
        JSON.parse(row.decision) as { records: { at: string; undone_at?: string }[] }
      ).records
      const newest = records[records.length - 1]!
      expect(newest.at).toBe(result.stamp)
      expect(newest.undone_at).toEqual(expect.any(String))
    }
    // The rules the Import stated stay (Undo takes back rows and lines, not what Pavel taught it).
    expect(await w.rules.list()).toEqual(rulesAfterImport)
    // The files are marked as before and the lines are back in the review, ready to import again.
    const month = store.deviceFiles.filter((f) => f.name !== 'pending.csv')
    expect(month).toHaveLength(3)
    expect(month.every((f) => f.imported_at === null && f.waiting > 0)).toBe(true)
    expect(store.deviceFiles.find((f) => f.name === 'pending.csv')!.imported_at).toBeInstanceOf(
      Date,
    )
    expect(store.phase).toBe('review')
    expect(store.staged.map((l) => l.ref).sort()).toEqual(stagedRefs)
    expect(store.canUndo).toBe(false)
    // The lines the files remembered leaving staging are forgotten with them.
    expect(await leftOf()).toEqual(leftBefore)
  })
})
