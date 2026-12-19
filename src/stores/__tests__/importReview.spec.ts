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
import { asUuid } from '@/db/uuid'
import { SqliteBudgetMovesRepository } from '@/db/repositories/budgets/moves'
import { otherZone } from '@/test-utils/zones'
import type { Transaction } from '@/db/types'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { closeWorld, newWorld, type World } from '@/import/__tests__/commitWorld'
import {
  BERLIN,
  CASH,
  FEES,
  GROCERIES,
  HOLIDAY,
  HOUSEHOLD,
  IDBANK,
  INTEREST,
  OWN_MOVES,
  RAINY,
  REVOLUT,
  REWE,
  TAXES,
  ZARA,
} from '@/import/__tests__/reviewFixtures'
import { planCommit, RowTakenTwiceError } from '@/import/commitPlan'
import { fakePdfjs, page, row as pdfRow } from '@/import/__tests__/runFixtures'
import { compareRuns, type PdfjsLike } from '@/import/pdfText'
import type { KeptEdit, ReviewLine, TextRun } from '@/import/types'
import { UNDO_BLOCKED, UNDO_INCOMPLETE, UNDO_SUPERSEDED } from '@/import/undo'
import { GitHubCsvBackend } from '@/sync/GitHubCsvBackend'
import type { SyncBackend } from '@/sync/SyncBackend'
import { runSync } from '@/sync/syncOrchestrator'
import type { RemoteState } from '@/sync/types'
import { FakeGitHubRemote, FakeSyncBackend } from '@/sync/__tests__/fakes'
import { useAccountsStore } from '../accounts'
import { useImportStore } from '../importReview'
import { useTagsStore } from '../tags'
import { useTimeSettingsStore } from '../timeSettings'
import { useTransactionsStore } from '../transactions'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

const mocks = vi.hoisted(() => ({
  saveFile: vi.fn<(file: File) => void>(),
  pdfjs: null as PdfjsLike | null,
}))
vi.mock('@/import/saveFile', () => ({ saveFile: mocks.saveFile }))
// The commit's plan, wrapped so a test can make it refuse; it plans as it does otherwise.
vi.mock('@/import/commitPlan', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/import/commitPlan')>()
  return { ...actual, planCommit: vi.fn(actual.planCommit) }
})
// A PDF is read by a fake pdf.js holding a made-up statement page.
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

// The import store over a migrated in-memory database (the review fixtures' accounts and tags)
// and an in-memory staging database, behind `@/db/init`. Every statement line is made up.

const CURRENT = 'revolut-csv|Current|EUR|'
const CURRENT_AMD = 'revolut-csv|Current|AMD|'
const SEEDED = '2026-10-01T09:00:00.000Z'

let w: World
let store: ReturnType<typeof useImportStore>

function fill(world: World): void {
  held.db = world.db
  held.settings = new SettingsRepository(world.db)
  held.tags = world.tags
  held.tagDetails = new TagDetailsRepository(world.db)
  held.accounts = new AccountsRepository(world.db)
  held.accountGroupings = new AccountGroupingsRepository(world.db)
  held.transactions = world.transactions
  held.balanceCorrections = new BalanceCorrectionsRepository(world.db)
  held.importLines = world.lines
  held.importRules = world.rules
  held.appliedRates = new AppliedRatesRepository(world.db)
  held.stagingDb = world.stagingDb
  held.staging = world.staging
  held.rateService = {
    ensure: async () => 0,
    ensureMany: vi.fn(async () => 0),
    lastAskFailed: () => false,
  }
}

/** A fresh Pinia and import store over the same two databases, loaded: what a reload finds. */
async function reloaded(): Promise<ReturnType<typeof useImportStore>> {
  setActivePinia(createPinia())
  const fresh = useImportStore()
  await fresh.load()
  return fresh
}

beforeEach(async () => {
  setActivePinia(createPinia())
  w = await newWorld()
  fill(w)
  // The lines are Berlin wall clocks, read in the home zone: Europe/Berlin, whatever the device's zone.
  await new SyncedSettingsRepository(w.db).set(HOME_ZONE, BERLIN)
  mocks.saveFile.mockReset()
  mocks.pdfjs = null
  store = useImportStore()
  await store.load()
})

afterEach(async () => {
  for (const s of [store, useTransactionsStore(), useAccountsStore(), useTagsStore()]) s.$dispose()
  await new Promise((resolve) => setTimeout(resolve, 10))
  vi.unstubAllGlobals()
  vi.useRealTimers()
  for (const key of Object.keys(held) as (keyof typeof held)[]) held[key] = null
  await closeWorld(w)
})

// ---------- the world ----------

/** A rule stated earlier, live in the app. */
async function liveRule(rule: ImportRuleInput): Promise<void> {
  await w.db.transaction((tx) => w.rules.saveIn(tx, [rule], SEEDED))
}

/** "<text> → <category>": a text rule, live. */
const textRule = (text: string, category: ShortId) =>
  liveRule({
    source: null,
    account_id: null,
    pattern: { type: 'text', text, prefix: false, kind: null, sign: null },
    outcome: { category_id: category },
  })

/** A balance correction: `account` holds `cents` at the Berlin wall clock `wall` (STMT-03.22). */
async function holds(account: ShortId, cents: number, wall: string): Promise<void> {
  await held.balanceCorrections!.create({
    account_id: account,
    balance: moneyAmount(cents, 2, 'EUR'),
    corrected_at: momentFromWallSeconds(wall.slice(0, 10), wall.slice(11), BERLIN),
  })
}

/** The day after `wall`'s, same time. */
function nextDay(wall: string): string {
  const d = new Date(`${wall.slice(0, 10)}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return `${d.toISOString().slice(0, 10)} ${wall.slice(11)}`
}

/** A completed card payment of Revolut's CSV, started at the Berlin wall clock `started`. */
const pay = (text: string, started: string, amount: string, over: Record<string, string> = {}) =>
  row({
    Description: text,
    'Started Date': started,
    'Completed Date': nextDay(started),
    Amount: amount,
    ...over,
  })

const fileOf = (name: string, text: string, type = 'text/csv') => new File([text], name, { type })

async function drop(name: string, ...rows: string[]) {
  await store.addFiles([fileOf(name, csv(...rows))])
  return store.files.find((f) => f.name === name)!
}

/** Drops a CSV and answers its Current part: Revolut EUR. */
async function dropAnswered(name: string, ...rows: string[]) {
  const file = await drop(name, ...rows)
  await store.answerPart(file.id, CURRENT, { account_id: REVOLUT })
  return store.files.find((f) => f.id === file.id) ?? file
}

const refOf = (file: { id: string }, position: number) => `${file.id}:${position}`

function lineOf(ref: string): ReviewLine {
  const line = store.review!.lines.find((l) => l.ref === ref || l.refs.includes(ref))
  if (!line) throw new Error(`no review line holds ${ref}`)
  return line
}

/** Pavel's expense from Revolut EUR at a Berlin wall clock, typed, in Groceries. */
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

/** Every live transaction with a leg on one of the review fixtures' accounts. */
const allTransactions = () =>
  w.transactions.listForImport([REVOLUT, HOLIDAY, IDBANK, RAINY, CASH], '2000-01-01')
const allLines = () =>
  w.lines.inPeriod([REVOLUT, HOLIDAY, IDBANK], new Date('2000-01-01'), new Date('2100-01-01'))

/** The line's own proposal with its categories replaced by one part of `category`: an edit as the dialog keeps it. */
function editOf(
  line: ReviewLine,
  category: ShortId | null,
  over: Partial<TransactionCreateInput> = {},
): KeptEdit {
  const p = line.proposal
  if (p === null || (p.action !== 'create' && p.action !== 'revive'))
    throw new Error('no create proposal')
  const input = p.input
  return {
    input: {
      ...input,
      categories: [
        { category_id: category, amount__from: input.amount__from, amount__to: input.amount__to },
      ],
      ...over,
    },
    newTags: [],
  }
}

/** A made-up page of Revolut's account statement (bank name and section heading above the table). */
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

// ---------- the tests ----------

describe('useImportStore', () => {
  it('stages a dropped CSV and asks for its accounts', async () => {
    expect(store.phase).toBe('empty')
    const names = await store.addFiles([
      fileOf('jan.csv', csv(pay('Lidl', '2026-01-02 18:41:07', '-12.34'))),
    ])
    expect(names).toEqual({ added: ['jan.csv'], already: [] })
    expect(store.files).toHaveLength(1)
    const file = store.files[0]!
    expect(file).toMatchObject({ name: 'jan.csv', format: 'revolut-csv', lines: 1, zone: BERLIN })
    expect(file.parts.map((p) => [p.key, p.answer])).toEqual([[CURRENT, null]])
    expect(store.staged).toHaveLength(1)
    expect(store.phase).toBe('accounts')
  })

  it('a file dropped twice is staged once', async () => {
    const text = csv(pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    expect(await store.addFiles([fileOf('a.csv', text), fileOf('copy.csv', text)])).toEqual({
      added: ['a.csv'],
      already: ['copy.csv'],
    })
    expect(await store.addFiles([fileOf('again.csv', text)])).toEqual({
      added: [],
      already: ['again.csv'],
    })
    expect(store.files).toHaveLength(1)
    expect(store.staged).toHaveLength(1)
    expect(store.deviceFiles).toHaveLength(1)
  })

  describe('files staged as a set by content (MTKR-340)', () => {
    const text = csv(pay('Lidl', '2026-01-02 18:41:07', '-12.34'))

    it('STMT-01.6 STMT-01.14 the same file twice is staged once, and the drop names the file it matches', async () => {
      await store.addFiles([fileOf('a.csv', text)])
      expect(await store.addFiles([fileOf('a.csv', text)])).toEqual({
        added: [],
        already: ['a.csv'],
      })
      expect(store.sameAs).toEqual([{ name: 'a.csv', as: 'a.csv', by: 'bytes' }])
      expect(store.files).toHaveLength(1)
    })

    it('STMT-01.6 STMT-01.14 the same bytes under another name are not staged, and name the staged file', async () => {
      await store.addFiles([fileOf('a.csv', text)])
      await store.addFiles([fileOf('copy.csv', text)])
      expect(store.sameAs).toEqual([{ name: 'copy.csv', as: 'a.csv', by: 'bytes' }])
      expect(store.files.map((f) => f.name)).toEqual(['a.csv'])
    })

    it('STMT-01.6 the same name with other bytes is a different file and is staged', async () => {
      await store.addFiles([fileOf('a.csv', text)])
      const other = csv(pay('Lidl', '2026-01-03 18:41:07', '-7.00'))
      expect(await store.addFiles([fileOf('a.csv', other)])).toEqual({
        added: ['a.csv'],
        already: [],
      })
      expect(store.sameAs).toEqual([])
      expect(store.files).toHaveLength(2)
    })

    it('STMT-01.6 STMT-01.14 two identical files in one drop stage one, the first named', async () => {
      expect(await store.addFiles([fileOf('x.csv', text), fileOf('y.csv', text)])).toEqual({
        added: ['x.csv'],
        already: ['y.csv'],
      })
      expect(store.sameAs).toEqual([{ name: 'y.csv', as: 'x.csv', by: 'bytes' }])
      expect(store.files).toHaveLength(1)
    })

    describe('the same data in other bytes (STMT-01.15)', () => {
      const two = csv(
        pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
        pay('Aldi', '2026-01-03 10:00:00', '-5.00'),
      )
      // Another export of the same statement: other line endings and a trailing blank line.
      const regenerated = two.replace(/\n/g, '\r\n') + '\r\n'

      it('STMT-01.15 a file with other bytes and the same statement is not staged, and names its match', async () => {
        await store.addFiles([fileOf('a.csv', two)])
        expect(await store.addFiles([fileOf('b.csv', regenerated)])).toEqual({
          added: [],
          already: ['b.csv'],
        })
        expect(store.sameAs).toEqual([{ name: 'b.csv', as: 'a.csv', by: 'data' }])
        expect(store.files).toHaveLength(1)
        expect(store.staged).toHaveLength(2)
      })

      it('STMT-01.15 two files of the same data in one drop stage the first', async () => {
        expect(await store.addFiles([fileOf('x.csv', two), fileOf('y.csv', regenerated)])).toEqual({
          added: ['x.csv'],
          already: ['y.csv'],
        })
        expect(store.sameAs).toEqual([{ name: 'y.csv', as: 'x.csv', by: 'data' }])
      })

      it('STMT-01.15 a statement with more lines or a longer period is another file and is staged', async () => {
        await store.addFiles([fileOf('a.csv', two)])
        const longer = csv(
          pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
          pay('Aldi', '2026-01-03 10:00:00', '-5.00'),
          pay('Rewe', '2026-01-09 10:00:00', '-3.00'),
        )
        expect(await store.addFiles([fileOf('b.csv', longer)])).toEqual({
          added: ['b.csv'],
          already: [],
        })
        const sameLinesOtherAmount = csv(
          pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
          pay('Aldi', '2026-01-03 10:00:00', '-5.01'),
        )
        await store.addFiles([fileOf('c.csv', sameLinesOtherAmount)])
        expect(store.files).toHaveLength(3)
      })
    })

    it('STMT-01.15 a staged file is read again at most once, and only when its period agrees', async () => {
      const jan = csv(pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
      const feb = csv(pay('Lidl', '2026-02-02 18:41:07', '-12.34'))
      await store.addFiles([fileOf('jan.csv', jan)])
      await store.addFiles([fileOf('feb.csv', feb)])
      // A reload: the fingerprints worked out while staging are gone.
      const fresh = await reloaded()
      const read = vi.spyOn(w.staging, 'content')
      // Another period: neither staged file is read again.
      await fresh.addFiles([fileOf('mar.csv', csv(pay('Lidl', '2026-03-02 18:41:07', '-1.00')))])
      expect(read).toHaveBeenCalledTimes(0)
      // The same January data with other bytes: only the January file is read, once.
      const again = jan.replace(/\n/g, '\r\n')
      await fresh.addFiles([fileOf('jan2.csv', again)])
      expect(read).toHaveBeenCalledTimes(1)
      await fresh.addFiles([fileOf('jan3.csv', again + '\r\n')])
      expect(read).toHaveBeenCalledTimes(1)
      expect(fresh.sameAs.map((e) => e.as)).toEqual(['jan.csv'])
    })

    it('STMT-01.15 a failed read of a staged file is not remembered and is tried again on the next drop', async () => {
      await store.addFiles([pdfOf('a.pdf', 'Jan 5, 2026')])
      const fresh = await reloaded()
      const good = mocks.pdfjs
      const content = w.staging.content.bind(w.staging)
      const read = vi.spyOn(w.staging, 'content').mockImplementationOnce(async (id) => {
        const bytes = await content(id)
        mocks.pdfjs = null // pdf.js fails to load for the read of the staged file
        return bytes
      })
      const b = pdfOf('b.pdf', 'Jan 5, 2026')
      mocks.pdfjs = good
      await fresh.addFiles([b])
      expect(fresh.sameAs).toEqual([])
      mocks.pdfjs = good
      await fresh.addFiles([pdfOf('c.pdf', 'Jan 5, 2026')])
      expect(read).toHaveBeenCalledTimes(2)
      expect(fresh.sameAs).toEqual([{ name: 'c.pdf', as: 'a.pdf', by: 'data' }])
    })

    it('STMT-01.14 a shared file matching a staged one names it too', async () => {
      await store.addFiles([fileOf('a.csv', text)])
      await store.receiveShared([fileOf('shared.csv', text)])
      expect(store.sameAs).toEqual([{ name: 'shared.csv', as: 'a.csv', by: 'bytes' }])
      expect(store.files).toHaveLength(1)
    })
  })

  it('answers move to the review', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await drop('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    expect(store.phase).toBe('accounts')
    await store.answerPart(file.id, CURRENT, { account_id: REVOLUT })
    expect(store.phase).toBe('review')
    expect(store.files[0]!.parts[0]).toMatchObject({
      answer: { account_id: REVOLUT },
      answer_source: 'asked',
    })
    const line = lineOf(refOf(file, 0))
    expect(line).toMatchObject({ group: 'new', ticked: true, account_id: REVOLUT })
    // The answer is staged as a part rule, saved with the next Import: kept for the Revolut
    // family, so it answers the part in a CSV or a PDF; a CSV alone says not whose it is.
    expect(await w.staging.value<ImportRuleInput[]>('rules')).toEqual([
      {
        source: null,
        account_id: null,
        pattern: { type: 'part', part: 'revolut|Current|EUR|' },
        outcome: { account_id: REVOLUT },
        // The file part it answers, kept in staging only.
        from: [`${file.id}\n${CURRENT}`],
      },
    ])
  })

  it('a new store instance finds the staged review', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
      pay('nahkauf', '2026-01-04 12:00:00', '-11.99'),
      pay('Lidl', '2026-01-05 10:00:00', '-7.00', { Fee: '0.15' }),
    )
    await store.setTicked([refOf(file, 0)], false)
    await store.decide(refOf(file, 1), { kind: 'ignore' })
    const edit = editOf(lineOf(refOf(file, 2)), HOUSEHOLD)
    await store.keep(refOf(file, 2), edit, { always: false })
    await store.answerPrompt({ kind: 'fee' }, FEES)

    const again = await reloaded()
    expect(again.phase).toBe('review')
    expect(again.files[0]!.parts[0]!.answer).toEqual({ account_id: REVOLUT })
    const line = (ref: string) => again.review!.lines.find((l) => l.ref === ref)!
    expect(line(refOf(file, 0)).ticked).toBe(false)
    expect(line(refOf(file, 1))).toMatchObject({
      group: 'seen',
      proposal: { action: 'ignore' },
      ticked: true,
    })
    expect(line(refOf(file, 2))).toMatchObject({ missing: [], ticked: true })
    expect(again.staged.find((l) => l.ref === refOf(file, 2))!.choice?.edit).toEqual(edit)
    expect(again.answers.fee).toBe(FEES)
    expect(line(refOf(file, 3)).missing).toEqual([])
  })

  it('a range of boxes ticks in one write, and the held review is the one a rebuild gives', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
      pay('nahkauf', '2026-01-04 12:00:00', '-11.99'),
      row({
        Type: 'Transfer',
        Product: 'Deposit',
        Description: 'RevPayment supporting withdrawal',
        'Started Date': '2026-01-05 09:00:00',
        'Completed Date': '2026-01-05 09:00:00',
        Amount: '-24.99',
      }),
    )
    const writes = vi.spyOn(w.staging, 'updateChoices')
    const refs = [0, 1, 2, 3].map((i) => refOf(file, i))
    await store.setTicked(refs, false)
    expect(writes).toHaveBeenCalledTimes(1)
    expect(writes.mock.calls[0]![0]).toHaveLength(4)
    expect(refs.map((r) => lineOf(r).ticked)).toEqual([false, false, false, false])
    await store.setTicked(refs, true)
    expect(writes).toHaveBeenCalledTimes(2)
    // The line naming no pocket is locked: a tick never takes it.
    expect(refs.map((r) => lineOf(r).ticked)).toEqual([true, true, true, false])
    const patched = store.review!.lines
    expect((await reloaded()).review!.lines).toEqual(patched)
  })

  it('Decide moves the line and ticks it', async () => {
    await textRule('Lidl', GROCERIES)
    await myRow(-1234, '2026-01-02 09:00:00')
    await store.load()
    const file = await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    const ref = refOf(file, 0)
    expect(lineOf(ref)).toMatchObject({ group: 'waits', reason: 'same_day_far', ticked: false })
    await store.decide(ref, { kind: 'separate' })
    expect(lineOf(ref)).toMatchObject({ group: 'new', ticked: true })
    expect(store.staged[0]!.choice).toEqual({ decision: { kind: 'separate' }, ticked: true })
  })

  it('MATCH-14.12 MATCH-14.13 Keep for import: the other line of the text follows its merchant and category, nothing written on it', async () => {
    const file = await dropAnswered(
      'jan.csv',
      pay('nahkauf', '2026-01-02 12:00:00', '-11.99'),
      pay('nahkauf', '2026-01-09 12:00:00', '-4.20', { Fee: '0.00' }),
      pay('Lidl', '2026-01-10 12:00:00', '-3.00'),
    )
    const [first, second, other] = [0, 1, 2].map((i) => refOf(file, i))
    expect(lineOf(second!)).toMatchObject({
      group: 'waits',
      reason: 'incomplete',
      missing: ['category'],
    })
    await store.keep(first!, editOf(lineOf(first!), HOUSEHOLD, { merchant_id: REWE }), {
      always: false,
    })
    const following = lineOf(second!)
    expect(following.missing).toEqual([])
    expect(following.proposal).toMatchObject({
      action: 'create',
      input: {
        merchant_id: REWE,
        amount__from: moneyAmount(420, 2, 'EUR'),
        categories: [{ category_id: HOUSEHOLD, amount__from: moneyAmount(420, 2, 'EUR') }],
      },
    })
    expect(store.staged.find((l) => l.ref === second)!.choice).toBeNull()
    // Another text is left as it was.
    expect(lineOf(other!).missing).toEqual(['category'])
    expect(store.staged.find((l) => l.ref === other)!.choice).toBeNull()
  })

  it('names the tags the review stages: a merchant made with the Import, and never a category', async () => {
    await textRule('nahkauf', HOUSEHOLD)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('nahkauf', '2026-01-02 12:00:00', '-11.99'),
      pay('Lidl', '2026-01-03 12:00:00', '-3.00'),
    )
    const [nahkauf, lidl] = [refOf(file, 0), refOf(file, 1)]
    // Lidl lacks a category: ticked, it still has none, and nothing is made for it (MTKR-291).
    await store.setTicked([lidl], true)
    await store.setCreateMerchant(nahkauf, true)
    const inputOf = (ref: string) => {
      const p = lineOf(ref).proposal
      return p && 'input' in p ? p.input : null
    }
    const merchant = inputOf(nahkauf)!.merchant_id!
    expect(inputOf(lidl)!.categories.map((c) => c.category_id)).toEqual([null])
    expect(useTagsStore().tags.map((t) => t.id)).not.toContain(merchant)
    expect(store.newTags).toEqual([{ id: merchant, kind: 'merchant', name: 'nahkauf' }])
    // A reload reads them from staging, and the ids stay.
    const again = await reloaded()
    expect(again.newTags.map((t) => t.id)).toEqual([merchant])
    // Once an Import made them, they are the app's tags, no longer new.
    await store.importSelected()
    expect(useTagsStore().tags.map((t) => t.id)).toContain(merchant)
    expect(store.newTags).toEqual([])
  })

  it('gives every review line the transaction it would write, what it lacks left empty or zero', async () => {
    await liveRule({
      source: null,
      account_id: null,
      pattern: { type: 'identifier', identifier: '****5678' },
      outcome: { account_id: IDBANK },
    })
    await store.load()
    const file = await drop(
      'jan.csv',
      row({
        Type: 'Transfer',
        Description: 'Transfer to ****5678',
        'Started Date': '2026-11-12 09:00:00',
        'Completed Date': '2026-11-12 09:00:00',
        Amount: '-200.00',
      }),
      row({
        Type: 'Transfer',
        Product: 'Deposit',
        Description: 'RevPayment supporting withdrawal',
        'Started Date': '2026-11-13 09:00:00',
        'Completed Date': '2026-11-13 09:00:00',
        Amount: '-24.99',
      }),
      pay('nahkauf', '2026-11-14 12:00:00', '-11.99'),
    )
    await store.answerPart(file.id, CURRENT, { account_id: REVOLUT })
    const [transfer, noAccount, incomplete] = [0, 1, 2].map((i) => refOf(file, i))
    const at = (wall: string) => momentFromWallSeconds(wall.slice(0, 10), wall.slice(11), BERLIN)

    // No rate for the day: no proposal, no preview; the far side is 0 until Pavel types it.
    expect(lineOf(transfer!)).toMatchObject({ reason: 'no_rate', proposal: null, preview: null })
    expect(store.draftInputOf(transfer!)).toMatchObject({
      account_id__from: REVOLUT,
      account_id__to: IDBANK,
      amount__from: moneyAmount(20000, 2, 'EUR'),
      amount__to: { value: 0, currency: 'AMD' },
      transaction_at: at('2026-11-12 09:00:00'),
      transaction_at_source: 'bank',
    })
    // No account (its part is not answered): the line alone, no account, no category.
    expect(lineOf(noAccount!)).toMatchObject({
      reason: 'no_account',
      proposal: null,
      preview: null,
    })
    expect(store.draftInputOf(noAccount!)).toMatchObject({
      account_id__from: null,
      account_id__to: null,
      amount__from: moneyAmount(2499, 2, 'EUR'),
      amount__to: moneyAmount(2499, 2, 'EUR'),
      transaction_at: at('2026-11-13 09:00:00'),
      transaction_at_source: 'bank',
      categories: [],
      merchant_id: null,
      description__auto: expect.objectContaining({ text: 'RevPayment supporting withdrawal' }),
    })
    // A line with a proposal: its input; with a kept edit: the edit.
    const proposal = lineOf(incomplete!).proposal
    expect(store.draftInputOf(incomplete!)).toEqual(
      proposal && 'input' in proposal ? proposal.input : 'no input',
    )
    const edit = editOf(lineOf(incomplete!), HOUSEHOLD)
    await store.keep(incomplete!, edit, { always: false })
    expect(store.draftInputOf(incomplete!)).toEqual(edit.input)
    expect(store.draftInputOf('nowhere:0')).toBeNull()
  })

  it('a line alone booked at 00:00 UTC opens with a date only, at its booking moment', async () => {
    await store.load()
    const file = await drop(
      'jan.csv',
      row({
        Type: 'Transfer',
        Product: 'Deposit',
        Description: 'Direct debit',
        // 01:00 in Berlin in November: 00:00 UTC, a booking with no time of day.
        'Started Date': '2026-11-13 01:00:00',
        'Completed Date': '2026-11-13 01:00:00',
        Amount: '-24.99',
      }),
    )
    expect(store.draftInputOf(refOf(file, 0)!)).toMatchObject({
      account_id__from: null,
      transaction_at: momentFromWallSeconds('2026-11-13', '01:00:00', BERLIN),
      transaction_at_source: 'date',
    })
  })

  it('TZ-12.1 an ATM line with no cash account opens as the line alone, at its time in the zone guessed for it', async () => {
    // Pavel typed a row in Yerevan the same morning: the line's zone is guessed from it.
    await myRow(-300, '2026-01-02 08:00:00', {
      transaction_at: momentFromWallSeconds('2026-01-02', '11:00:00', 'Asia/Yerevan'),
    })
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      row({
        Type: 'ATM',
        Description: 'Cash at Main St',
        'Started Date': '2026-01-02 10:00:00',
        'Completed Date': '2026-01-02 10:00:00',
        Amount: '-50.00',
      }),
    )
    const ref = refOf(file, 0)
    expect(lineOf(ref)).toMatchObject({
      missing: ['cash_account'],
      proposal: null,
      preview: null,
      guess: { zone: { value: 'Asia/Yerevan' } },
    })
    expect(store.draftInputOf(ref)).toMatchObject({
      account_id__from: REVOLUT,
      account_id__to: null,
      amount__from: moneyAmount(5000, 2, 'EUR'),
      // 10:00 in Berlin, the statement's zone, is 13:00 in Yerevan.
      transaction_at: momentFromWallSeconds('2026-01-02', '13:00:00', 'Asia/Yerevan'),
      categories: [],
    })
  })

  it('Always stages a rule written with the import', async () => {
    const file = await dropAnswered('jan.csv', pay('nahkauf', '2026-01-02 12:00:00', '-11.99'))
    const ref = refOf(file, 0)
    await store.keep(ref, editOf(lineOf(ref), HOUSEHOLD), { always: true })
    const text = { type: 'text', text: 'nahkauf', prefix: false, kind: null, sign: null }
    expect(await w.staging.value<ImportRuleInput[]>('rules')).toContainEqual({
      source: null,
      account_id: null,
      pattern: text,
      outcome: { category_id: HOUSEHOLD },
    })
    expect((await w.rules.list()).some((r) => r.pattern.type === 'text')).toBe(false)
    await store.importSelected()
    const saved = (await w.rules.list()).find((r) => r.pattern.type === 'text')
    expect(saved).toMatchObject({ pattern: text, outcome: { category_id: HOUSEHOLD } })
    expect(store.rules.some((r) => r.id === saved!.id)).toBe(true)
    expect(await w.staging.value('rules')).toBeNull()
    // A later file with the text is guessed by the rule (its Current answered: a CSV alone whose
    // opening continues no account is asked, STMT-03.22).
    const later = await dropAnswered('feb.csv', pay('nahkauf', '2026-02-02 12:00:00', '-8.00'))
    expect(lineOf(refOf(later, 0)).guess?.category).toEqual({
      value: HOUSEHOLD,
      source: { kind: 'rule', rule_id: saved!.id },
    })
  })

  it('Save now imports one row and leaves the rest staged', async () => {
    const file = await dropAnswered(
      'jan.csv',
      pay('nahkauf', '2026-01-02 12:00:00', '-11.99'),
      pay('Lidl', '2026-01-03 12:00:00', '-3.00'),
    )
    const ref = refOf(file, 0)
    await store.saveNow(ref, editOf(lineOf(ref), HOUSEHOLD), {
      always: false,
    })
    const rows = await allTransactions()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.categories.map((c) => c.category_id)).toEqual([HOUSEHOLD])
    expect(store.staged.map((l) => l.ref)).toEqual([refOf(file, 1)])
    expect(store.result).toBeNull()
    expect(store.phase).toBe('review')
    expect((await allLines()).map((l) => l.state)).toEqual(['imported'])
  })

  it('Save now refuses a line that cannot be imported yet, and keeps the edit', async () => {
    const file = await dropAnswered(
      'jan.csv',
      row({
        Type: 'Transfer',
        Product: 'Deposit',
        Description: 'RevPayment supporting withdrawal',
        'Started Date': '2026-01-05 09:00:00',
        'Completed Date': '2026-01-05 09:00:00',
        Amount: '-24.99',
      }),
    )
    const ref = refOf(file, 0)
    const amount = moneyAmount(2499, 2, 'EUR')
    const edit: KeptEdit = {
      input: {
        // Naming none of the pockets it offers (MTKR-353 would answer one): the line stays locked.
        account_id__from: null,
        account_id__to: null,
        amount__from: amount,
        amount__to: amount,
        transaction_at: momentFromWallSeconds('2026-01-05', '09:00:00', BERLIN),
        date_override: null,
        tags: [],
        categories: [{ category_id: HOUSEHOLD, amount__from: amount, amount__to: amount }],
        location_lat: null,
        location_lon: null,
        location_id: null,
      },
      newTags: [],
    }
    await expect(store.saveNow(ref, edit, { always: false })).rejects.toThrow(
      'Kept for import, but not saved: pick one of its choices first.',
    )
    expect(await allTransactions()).toEqual([])
    expect(store.staged[0]!.choice?.edit).toEqual(edit)
  })

  it('Import selected writes the ticked lines and leaves the rest staged', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
      pay('Lidl', '2026-01-04 10:00:00', '-6.00'),
    )
    await store.setTicked([refOf(file, 1)], false)
    const result = await store.importSelected()
    expect(result).toMatchObject({ lines: 2, files: 1, created: 2, still_waiting: 1, not_again: 0 })
    expect(store.result).toEqual(result)
    expect(store.phase).toBe('result')
    expect(await allTransactions()).toHaveLength(2)
    expect(store.staged.map((l) => l.ref)).toEqual([refOf(file, 1)])
    expect(store.importedSoFar.map((x) => x.account_id)).toEqual([REVOLUT])
    // The part rule went in with the Import.
    expect((await w.rules.list()).map((r) => r.pattern)).toContainEqual({
      type: 'part',
      part: 'revolut|Current|EUR|',
    })
    store.dismissResult()
    expect(store.phase).toBe('review')
  })

  it('Import all as is creates only complete transactions', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('nahkauf', '2026-01-03 12:00:00', '-11.99'),
      pay('Lidl', '2026-01-04 10:00:00', '-5.00'),
    )
    // A complete line goes in unticked too; a waiting one only when ticked.
    await store.setTicked([refOf(file, 2)], false)
    expect(store.allAsIsCounts).toEqual({
      total: 2,
      waitingTicked: 0,
      waitingLeft: 1,
      incompleteLeft: 1,
    })
    const result = await store.importAllAsIs()
    expect(result.created).toBe(2)
    const rows = await allTransactions()
    expect(rows.map((t) => t.categories.map((c) => c.category_id))).toEqual([
      [GROCERIES],
      [GROCERIES],
    ])
    expect(store.staged.map((l) => l.ref)).toEqual([refOf(file, 1)])
    expect(lineOf(refOf(file, 1))).toMatchObject({ group: 'waits', reason: 'incomplete' })
  })

  it('STAGE-08.19 a ticked incomplete line stays, and no category is made for it', async () => {
    const file = await dropAnswered('jan.csv', pay('nahkauf', '2026-01-02 12:00:00', '-11.99'))
    const ref = refOf(file, 0)
    await store.setTicked([ref], true)
    expect((await w.staging.value<unknown[]>('new_tags')) ?? []).toEqual([])
    await store.importSelected()
    expect(await allTransactions()).toEqual([])
    expect(lineOf(ref)).toMatchObject({ group: 'waits', missing: ['category'], ticked: true })
    expect(
      useTagsStore()
        .tags.filter((t) => t.kind === 'category')
        .map((t) => t.name),
    ).not.toContain('To sort')
  })

  it('a new merchant is made with the Import when Pavel asks for it', async () => {
    await textRule('nahkauf', HOUSEHOLD)
    await store.load()
    const file = await dropAnswered('jan.csv', pay('nahkauf', '2026-01-02 12:00:00', '-11.99'))
    const ref = refOf(file, 0)
    expect(lineOf(ref).guess?.new_merchant).toBe('nahkauf')
    await store.setCreateMerchant(ref, true)
    const proposal = lineOf(ref).proposal
    const merchant = proposal && 'input' in proposal ? proposal.input.merchant_id : null
    expect(merchant).toEqual(expect.any(String))
    await store.importSelected()
    expect(useTagsStore().tags.find((t) => t.id === merchant)).toMatchObject({
      kind: 'merchant',
      name: 'nahkauf',
    })
    expect((await allTransactions())[0]!.merchant_id).toBe(merchant)
  })

  it('asks for the rates the review lacks in the background, and builds the review again when they come', async () => {
    await liveRule({
      source: null,
      account_id: null,
      pattern: { type: 'identifier', identifier: '****5678' },
      outcome: { account_id: IDBANK },
    })
    const ensureMany = vi.fn(async (days: string[], pairs: [string, string][]) => {
      for (const day of days)
        for (const [x, y] of pairs) await held.appliedRates!.setManual(day, x, y, 390)
      return days.length
    })
    held.rateService = { ensure: async () => 0, ensureMany, lastAskFailed: () => false }
    await store.load()
    const file = await drop(
      'jan.csv',
      row({
        Type: 'Transfer',
        Description: 'Transfer to ****5678',
        'Started Date': '2026-11-12 09:00:00',
        'Completed Date': '2026-11-12 09:00:00',
        Amount: '-200.00',
      }),
    )
    const ref = refOf(file, 0)
    // Answering the part builds the review: the transfer has no rate for its day yet.
    const answering = store.answerPart(file.id, CURRENT, { account_id: REVOLUT })
    await answering
    expect(ensureMany).toHaveBeenCalledWith(expect.arrayContaining(['2026-11-12']), [
      ['EUR', 'AMD'],
    ])
    await vi.waitFor(() => expect(lineOf(ref).missing).not.toContain('rate'))
    const proposal = lineOf(ref).proposal
    expect(proposal && 'input' in proposal ? proposal.input.amount__to : null).toEqual(
      moneyAmount(7800000, 2, 'AMD'),
    )
  })

  it('a rate missed while offline is asked again after the next load, not before', async () => {
    await liveRule({
      source: null,
      account_id: null,
      pattern: { type: 'identifier', identifier: '****5678' },
      outcome: { account_id: IDBANK },
    })
    const ensureMany = vi.fn(async () => {
      throw new Error('offline')
    })
    held.rateService = { ensure: async () => 0, ensureMany, lastAskFailed: () => false }
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      row({
        Type: 'Transfer',
        Description: 'Transfer to ****5678',
        'Started Date': '2026-11-12 09:00:00',
        'Completed Date': '2026-11-12 09:00:00',
        Amount: '-200.00',
      }),
    )
    const asked = ensureMany.mock.calls.length
    expect(asked).toBeGreaterThan(0)
    await store.setZone(file.id, BERLIN)
    expect(ensureMany.mock.calls.length).toBe(asked)
    await store.load()
    expect(ensureMany.mock.calls.length).toBeGreaterThan(asked)
  })

  it('TZ-11.1 TZ-11.9 a CSV dropped again is read in the zone its lines were recorded in', async () => {
    // A zone whose offset differs from the run's, so the overlap cannot match by accident.
    const { zone } = otherZone(new Date('2026-01-02T10:00:00Z'))
    await textRule('Lidl', GROCERIES)
    await store.load()
    const lines = [
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
      pay('Lidl', '2026-01-04 10:00:00', '-6.00'),
    ]
    const first = await dropAnswered('jan.csv', ...lines)
    expect(store.files[0]).toMatchObject({ zone: BERLIN, zone_source: 'default' })
    await store.setZone(first.id, zone)
    await store.importSelected()
    store.dismissResult()
    expect((await allTransactions()).map((t) => t.transaction_at.zone)).toEqual([zone, zone, zone])
    const later = await drop('jan-feb.csv', ...lines, pay('Lidl', '2026-02-01 10:00:00', '-9.00'))
    expect(later).toMatchObject({ zone, zone_source: 'overlap' })
    expect([0, 1, 2, 3].map((i) => lineOf(refOf(later, i)).group)).toEqual([
      'seen',
      'seen',
      'seen',
      'new',
    ])
  })

  it('a rule saved by hand guides the review at once, and removing it takes it back', async () => {
    const file = await dropAnswered('jan.csv', pay('nahkauf', '2026-01-02 12:00:00', '-11.99'))
    const ref = refOf(file, 0)
    expect(lineOf(ref).missing).toEqual(['category'])
    await store.saveRule({
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'nahkauf', prefix: false, kind: null, sign: null },
      outcome: { category_id: HOUSEHOLD },
    })
    const saved = store.rules.find((r) => r.pattern.type === 'text')!
    expect((await w.rules.list()).map((r) => r.id)).toContain(saved.id)
    expect(lineOf(ref)).toMatchObject({ missing: [], guess: { category: { value: HOUSEHOLD } } })
    await store.removeRule(saved.id)
    expect(store.rules.some((r) => r.id === saved.id)).toBe(false)
    expect(lineOf(ref).missing).toEqual(['category'])
  })

  it('the first-time questions are staged as rules: cash and tax; moves between your own accounts ask none', async () => {
    const at = '2026-01-07 13:00:00'
    const file = await drop(
      'jan.csv',
      row({
        Type: 'ATM',
        Description: 'Cash at Main St',
        'Started Date': '2026-01-02 10:00:00',
        'Completed Date': '2026-01-02 10:00:00',
        Amount: '-50.00',
      }),
      row({
        Type: 'Interest',
        Description: 'Interest earned',
        'Started Date': '2026-01-03 01:00:00',
        'Completed Date': '2026-01-03 01:00:00',
        Amount: '0.14',
        Fee: '0.04',
      }),
      row({
        Type: 'Transfer',
        Description: 'To EUR Rainy day',
        'Started Date': at,
        'Completed Date': at,
        Amount: '-100.00',
      }),
      row({
        Type: 'Transfer',
        Product: 'Deposit',
        Description: 'To EUR Rainy day',
        'Started Date': at,
        'Completed Date': at,
        Amount: '100.00',
      }),
    )
    await store.answerPart(file.id, CURRENT, { account_id: REVOLUT })
    await store.answerPart(file.id, 'revolut-csv|Deposit|EUR|Rainy day', { account_id: RAINY })
    expect(store.prompts).toEqual([{ kind: 'cash', currency: 'EUR' }, { kind: 'tax' }])
    await store.answerPrompt({ kind: 'cash', currency: 'EUR' }, CASH)
    await store.answerPrompt({ kind: 'tax' }, TAXES)
    expect(store.prompts).toEqual([])
    expect(store.answers).toEqual({ cash: { EUR: CASH }, fee: null, tax: TAXES })
    const staged = (await w.staging.value<ImportRuleInput[]>('rules'))!
    expect(staged.filter((r) => r.pattern.type !== 'part')).toEqual([
      {
        source: null,
        account_id: null,
        pattern: { type: 'cash', currency: 'EUR' },
        outcome: { account_id: CASH },
      },
      { source: null, account_id: null, pattern: { type: 'tax' }, outcome: { category_id: TAXES } },
    ])
    const pair = lineOf(refOf(file, 2))
    expect(pair).toMatchObject({ group: 'pair', missing: [] })
  })

  it("two of Pavel's own choices on one row are refused, naming the lines", async () => {
    await textRule('Lidl', GROCERIES)
    const mine = await myRow(-1500, '2026-01-02 08:00:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 10:00:00', '-10.00'),
      pay('Lidl', '2026-01-02 11:00:00', '-20.00'),
    )
    const [a, b] = [refOf(file, 0), refOf(file, 1)]
    // The review never gives one row to two lines by itself (commitPlan.spec reaches the refusal
    // with a patched review): here the plan refuses.
    vi.mocked(planCommit).mockImplementationOnce(() => {
      throw new RowTakenTwiceError(mine.id, [a, b])
    })
    await expect(store.importSelected()).rejects.toThrow(RowTakenTwiceError)
    expect(store.takenTwice).toEqual({ transaction_id: mine.id, refs: [a, b] })
    expect(await allTransactions()).toEqual([mine])
  })

  it('an Import refused for one row taken twice still unticks the lines it found changed', async () => {
    await textRule('Lidl', GROCERIES)
    const typed = await myRow(-1234, '2026-01-02 18:41:00')
    const mine = await myRow(-1500, '2026-01-03 08:00:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-10.00'),
    )
    const [adds, other] = [refOf(file, 0), refOf(file, 1)]
    expect(lineOf(adds)).toMatchObject({ group: 'adds', ticked: true })
    // Deleted elsewhere before Import: the line would now be New, which Pavel has not seen.
    await w.transactions.softDelete(typed.id)
    vi.mocked(planCommit).mockImplementationOnce(() => {
      throw new RowTakenTwiceError(mine.id, [other])
    })
    await expect(store.importSelected()).rejects.toThrow(RowTakenTwiceError)
    expect(store.changedSince).toEqual([adds])
    expect(lineOf(adds)).toMatchObject({ group: 'new', ticked: false })
    expect(await allTransactions()).toHaveLength(1)
  })

  it('Ignore selected with nothing ticked writes nothing', async () => {
    const file = await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    await store.addFiles([fileOf('notes.txt', 'nothing to see')])
    await store.setTicked([refOf(file, 0)], false)
    await store.ignoreSelected()
    expect(await w.rules.list()).toEqual([])
    expect(await w.staging.value('rules')).not.toBeNull()
    expect(store.files.map((f) => f.name)).toEqual(['jan.csv', 'notes.txt'])
    expect(await allLines()).toEqual([])
  })

  it('Ignore selected remembers the lines as ignored', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    await store.setTicked([refOf(file, 1)], false)
    await store.ignoreSelected()
    const lines = await allLines()
    expect(lines.map((l) => [l.state, l.transaction_id])).toEqual([['skipped', null]])
    expect(await allTransactions()).toEqual([])
    // The ignored line stays in the review, unticked, under Seen before (design §9.5).
    expect(store.staged.map((l) => l.ref)).toEqual([refOf(file, 0), refOf(file, 1)])
    expect(lineOf(refOf(file, 0))).toMatchObject({
      group: 'seen',
      why: 'Ignored earlier.',
      ticked: false,
    })
    expect(store.result).toBeNull()
    // Dropped again in a later export, the line shows as ignored earlier: while the ignored line
    // is still in the review, the same bank line shows in it.
    const later = await drop('jan-again.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    await store.answerPart(later.id, CURRENT, { account_id: REVOLUT })
    const shownIn = store.review!.lines.find((l) => l.merged.includes(refOf(later, 0)))
    expect(shownIn).toMatchObject({ ref: refOf(file, 0), group: 'seen', why: 'Ignored earlier.' })
  })

  it('combine and uncombine three lines of one account, and refuse lines of two accounts', async () => {
    await textRule('Yandex Taxi', HOUSEHOLD)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Yandex Taxi', '2026-01-02 18:00:00', '-20.00'),
      pay('Yandex Taxi', '2026-01-02 18:05:00', '-15.00'),
      pay('Yandex Taxi', '2026-01-02 18:09:00', '-20.00'),
    )
    const amd = await drop(
      'amd.csv',
      row({ Currency: 'AMD', Description: 'Yandex Taxi', Amount: '-2000.00' }),
    )
    await store.answerPart(amd.id, CURRENT_AMD, { account_id: IDBANK })
    const refs = [0, 1, 2].map((i) => refOf(file, i))
    await expect(store.combine([refs[0]!, refOf(amd, 0)])).rejects.toThrow(
      'Combine lines of one account only',
    )
    expect(store.staged.every((l) => l.choice?.combine === undefined)).toBe(true)

    await store.combine(refs)
    const combined = lineOf(refs[1]!)
    expect(combined.ref).toBe(refs[0])
    expect(combined.refs).toEqual(refs)
    expect(combined.proposal).toMatchObject({
      action: 'create',
      input: { amount__from: moneyAmount(5500, 2, 'EUR') },
    })
    expect(store.review!.lines.filter((l) => l.account_id === REVOLUT)).toHaveLength(1)

    await store.uncombine(refs[2]!)
    expect(refs.map((r) => lineOf(r).ref)).toEqual(refs)
    expect(store.staged.every((l) => l.choice?.combine === undefined)).toBe(true)
  })

  it('a pick is kept as a decision and survives a reload', async () => {
    await textRule('Lidl', GROCERIES)
    const mine = await myRow(-1250, '2026-01-05 15:30:00')
    await store.load()
    const file = await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    const ref = refOf(file, 0)
    expect(store.pickableFor([ref]).map((t) => t.id)).toEqual([mine.id])
    await store.decide(ref, { kind: 'pick', transaction_id: mine.id })
    expect(lineOf(ref)).toMatchObject({
      group: 'adds',
      ticked: true,
      proposal: { action: 'add', transaction_id: mine.id },
    })
    const again = await reloaded()
    expect(again.review!.lines.find((l) => l.ref === ref)).toMatchObject({
      group: 'adds',
      proposal: { action: 'add', transaction_id: mine.id },
    })
  })

  it('a pick for a selection combines the lines and decides on the first', async () => {
    await textRule('Yandex Taxi', HOUSEHOLD)
    const mine = await myRow(-3500, '2026-01-02 19:00:00', {
      categories: [
        {
          category_id: HOUSEHOLD,
          amount__from: moneyAmount(3500, 2, 'EUR'),
          amount__to: moneyAmount(3500, 2, 'EUR'),
        },
      ],
    })
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Yandex Taxi', '2026-01-02 18:00:00', '-20.00'),
      pay('Yandex Taxi', '2026-01-02 18:05:00', '-15.00'),
    )
    const [first, second] = [refOf(file, 0), refOf(file, 1)]
    await store.combine([first, second])
    // The page decides on the selection's first line; a decision on any member lands there too.
    await store.decide(second, { kind: 'pick', transaction_id: mine.id })
    const choice = (ref: string) => store.staged.find((l) => l.ref === ref)!.choice
    expect(choice(first)).toMatchObject({
      combine: first,
      decision: { kind: 'pick', transaction_id: mine.id },
    })
    expect(choice(second)).toEqual({ combine: first })
    const line = lineOf(first)
    expect(line.refs).toEqual([first, second])
    expect(line.proposal).toMatchObject({ action: 'add', transaction_id: mine.id })
  })

  it('a pocket picked for a line naming none is kept as its account, and can be taken back', async () => {
    const file = await dropAnswered(
      'jan.csv',
      row({
        Type: 'Transfer',
        Product: 'Deposit',
        Description: 'RevPayment supporting withdrawal',
        'Started Date': '2026-01-05 09:00:00',
        'Completed Date': '2026-01-05 09:00:00',
        Amount: '-24.99',
      }),
    )
    const ref = refOf(file, 0)
    expect(lineOf(ref)).toMatchObject({ locked: true, account_id: null })
    expect(lineOf(ref).choices).toContainEqual({ kind: 'account', account_id: HOLIDAY })
    await store.decide(ref, { kind: 'account', account_id: HOLIDAY })
    expect(store.staged[0]!.choice).toEqual({ account_id: HOLIDAY })
    expect(lineOf(ref)).toMatchObject({ account_id: HOLIDAY, locked: false })
    expect(lineOf(ref).choices.some((d) => d.kind === 'account' || d.kind === 'pocket')).toBe(false)
    await store.setLineAccount(ref, null)
    expect(store.staged[0]!.choice).toBeNull()
    expect(lineOf(ref)).toMatchObject({ locked: true, account_id: null })
  })

  it('after an Import the fee question is not asked again', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34', { Fee: '0.15' }))
    expect(store.prompts).toEqual([{ kind: 'fee' }])
    await store.answerPrompt({ kind: 'fee' }, FEES)
    expect(store.prompts).toEqual([])
    await store.importSelected()
    store.dismissResult()
    expect((await w.rules.list()).find((r) => r.pattern.type === 'fee')?.outcome).toEqual({
      category_id: FEES,
    })

    // A later file, whose opening (456.78 + 7.00 + 0.20) continues the account's balance, is
    // answered (STMT-03.22), and its fee needs no question.
    await holds(REVOLUT, 46398, '2026-02-01 12:00:00')
    await drop('feb.csv', pay('Lidl', '2026-02-02 18:41:07', '-7.00', { Fee: '0.20' }))
    expect(store.phase).toBe('review')
    expect(store.prompts).toEqual([])
    await store.discard()
    await drop('feb.csv', pay('Lidl', '2026-02-02 18:41:07', '-7.00', { Fee: '0.20' }))
    expect(store.prompts).toEqual([])
    expect(store.answers.fee).toBe(FEES)
  })

  it('a refund finds a payment from before the files', async () => {
    const payment = await myRow(-3120, '2025-12-01 10:05:00', { merchant_id: REWE })
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      row({
        Type: 'Card Refund',
        Description: 'Rewe',
        'Started Date': '2026-01-02 09:00:00',
        'Completed Date': '2026-01-03 09:00:00',
        Amount: '31.20',
      }),
    )
    expect(lineOf(refOf(file, 0)).guess?.category).toEqual({
      value: GROCERIES,
      source: { kind: 'refunded', transaction_id: payment.id },
    })
  })

  it('names the pocket statements missing on the file', async () => {
    const file = await drop(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      row({
        Type: 'Transfer',
        Product: 'Deposit',
        Description: 'To EUR Holiday',
        'Started Date': '2026-01-04 09:00:00',
        'Completed Date': '2026-01-04 09:00:00',
        Amount: '50.00',
      }),
    )
    expect(file.missing_pockets).toEqual(['Holiday'])
  })

  it('STMT-02.15 names the pocket an export names only in its Current transfers, until its statement is dropped, and never blocks the review', async () => {
    const transfer = (text: string, started: string, amount: string) =>
      row({
        Type: 'Transfer',
        Description: text,
        'Started Date': started,
        'Completed Date': started,
        Amount: amount,
      })
    // A Current-only export (MTKR-344): the pocket's moves are Current transfers naming it.
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      transfer('To Rainy day', '2026-01-04 09:00:00', '-50.00'),
      transfer('From Rainy day', '2026-01-09 09:00:00', '20.00'),
      // People: paid "To <name>" in the older exports, paying in "Transfer from <name>".
      transfer('To Anna Example', '2026-01-05 09:00:00', '-30.00'),
      transfer('Transfer from Bea Sample', '2026-01-06 09:00:00', '15.00'),
      // Money going out with "From" names no pocket.
      transfer('From Car fund', '2026-01-07 09:00:00', '-5.00'),
    )
    expect(file.missing_pockets).toEqual(['Rainy day'])
    expect(store.phase).toBe('review')
    // An export that also lists a pocket's Deposit lines names it once, whichever lines name it.
    const both = await drop(
      'feb.csv',
      row({
        Type: 'Transfer',
        Product: 'Deposit',
        Description: 'To EUR Holiday',
        'Started Date': '2026-02-04 09:00:00',
        'Completed Date': '2026-02-04 09:00:00',
        Amount: '50.00',
      }),
      transfer('From EUR Holiday', '2026-02-06 09:00:00', '10.00'),
      transfer('From Rainy day', '2026-02-09 09:00:00', '20.00'),
      // A pocket whose own name starts with a currency code keeps it.
      transfer('From EUR Reserve', '2026-02-11 09:00:00', '5.00'),
    )
    expect(both.missing_pockets).toEqual(['Holiday', 'Rainy day', 'EUR Reserve'])
    // The savings statement of Rainy day, as its CSV export.
    await store.addFiles([
      fileOf(
        'rainy.csv',
        [
          'Date,Description,Gross Interest,Money in,Money out,Balance',
          `"Jan 4, 2026",Deposit to 'Rainy day',,"€50.00",,"€50.00"`,
          `"Jan 9, 2026",Withdrawal from 'Rainy day',,,"€20.00","€30.00"`,
        ].join('\n'),
      ),
    ])
    expect(store.files.find((f) => f.name === 'jan.csv')!.missing_pockets).toEqual([])
    expect(store.files.find((f) => f.name === 'feb.csv')!.missing_pockets).toEqual([
      'Holiday',
      'EUR Reserve',
    ])
  })

  it('Discard forgets the review and records nothing', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const kept = await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    await store.importSelected()
    store.dismissResult()
    const dropped = await dropAnswered('feb.csv', pay('Lidl', '2026-02-02 18:41:07', '-7.00'))
    expect(store.deviceFiles.map((f) => f.id)).toEqual([dropped.id, kept.id])
    await store.discard()
    expect(store.staged).toEqual([])
    expect(store.files).toEqual([])
    expect(store.phase).toBe('empty')
    expect(store.deviceFiles.map((f) => f.id)).toEqual([kept.id])
    expect(await allLines()).toHaveLength(1)
    expect(await allTransactions()).toHaveLength(1)
    expect(await w.staging.value('rules')).toBeNull()
  })

  it('removing a file takes its lines out', async () => {
    const a = await dropAnswered('a.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    const b = await dropAnswered('b.csv', pay('Lidl', '2026-02-02 18:41:07', '-7.00'))
    await store.removeFile(b.id)
    expect(store.files.map((f) => f.id)).toEqual([a.id])
    expect(store.staged.map((l) => l.file_id)).toEqual([a.id])
    expect(store.deviceFiles.map((f) => f.id)).toEqual([a.id])
  })

  it("TZ-11.3 changing a file's zone keys its lines again", async () => {
    const file = await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    const before = lineOf(refOf(file, 0)).key!
    expect(before.line_at.toISOString()).toBe('2026-01-02T17:41:07.000Z')
    await store.setZone(file.id, 'Asia/Yerevan')
    expect(store.files[0]).toMatchObject({ zone: 'Asia/Yerevan', zone_source: 'typed' })
    const after = lineOf(refOf(file, 0)).key!
    expect(after.line_at.toISOString()).toBe('2026-01-02T14:41:07.000Z')
    expect(after.line_key).not.toBe(before.line_key)
  })

  it('lines not offered leave staging with an Import', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const lines = [
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    ]
    await dropAnswered('jan.csv', ...lines)
    await store.importSelected()
    store.dismissResult()
    // A later export with the same two lines and a new one.
    const later = await drop('jan-feb.csv', ...lines, pay('Lidl', '2026-02-01 10:00:00', '-9.00'))
    expect([0, 1, 2].map((i) => lineOf(refOf(later, i)).group)).toEqual(['seen', 'seen', 'new'])
    const result = await store.importSelected()
    expect(result).toMatchObject({ lines: 1, created: 1, not_again: 2, still_waiting: 0 })
    expect(store.staged).toEqual([])
    expect(await allTransactions()).toHaveLength(3)
  })

  it('keeps an imported file on the device and downloads it byte for byte under its name', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const text = csv(
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-05 10:00:00', '-5.00'),
    )
    const dropped = fileOf('statement.csv', text)
    await store.addFiles([dropped])
    await store.answerPart(store.files[0]!.id, CURRENT, { account_id: REVOLUT })
    await store.importSelected()
    store.dismissResult()
    expect(store.phase).toBe('empty')
    expect(store.files).toEqual([])
    const bytes = new Uint8Array(await dropped.arrayBuffer())
    const [kept] = store.deviceFiles
    expect(store.deviceFiles).toHaveLength(1)
    expect(kept).toMatchObject({
      name: 'statement.csv',
      format: 'revolut-csv',
      period: { from: '2026-01-02', to: '2026-01-06' },
      size: bytes.byteLength,
      waiting: 0,
    })
    expect(kept!.imported_at).toBeInstanceOf(Date)
    const file = await store.downloadFile(kept!.id)
    expect(file.name).toBe('statement.csv')
    expect(file.type).toBe('text/csv')
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes)
    expect(mocks.saveFile).toHaveBeenCalledExactlyOnceWith(file)
  })

  it('a file dropped again after its Import is read into the review again, its lines seen before', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const text = csv(pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    const first = await dropAnswered('statement.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    await store.importSelected()
    store.dismissResult()
    expect(await store.addFiles([fileOf('statement-again.csv', text)])).toEqual({
      added: ['statement-again.csv'],
      already: [],
    })
    // Under its own row: one file on the device, back in the review.
    expect(store.deviceFiles.map((f) => f.id)).toEqual([first.id])
    expect(store.files.map((f) => f.id)).toEqual([first.id])
    expect(lineOf(refOf(first, 0))).toMatchObject({ group: 'seen', transaction_deleted: false })
  })

  it('a line seen before whose row was moved far back is still known to be live', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    // A pending line: its recorded line is no example of the memory's, so nothing else reads its row.
    const pending = pay('Lidl', '2026-01-02 18:41:07', '-12.34', {
      State: 'PENDING',
      'Completed Date': '',
      Balance: '',
    })
    const text = csv(pending)
    const first = await dropAnswered('statement.csv', pending)
    await store.importSelected()
    store.dismissResult()
    // Pavel moves the row half a year back: no list around the file's period holds it.
    const [t] = await allTransactions()
    await w.transactions.update(t!.id, {
      transaction_at: momentFromWallSeconds('2025-06-01', '12:00:00', BERLIN),
    })
    await store.addFiles([fileOf('statement-again.csv', text)])
    expect(lineOf(refOf(first, 0))).toMatchObject({
      group: 'seen',
      transaction_deleted: false,
      proposal: null,
    })
  })

  it("the memory learns from the earlier lines of the merchant a line's text names", async () => {
    const file = await dropAnswered(
      'jan.csv',
      pay('REWE Markt 0815', '2026-01-02 18:41:07', '-12.34'),
    )
    const ref = refOf(file, 0)
    await store.saveNow(ref, editOf(lineOf(ref), HOUSEHOLD, { merchant_id: REWE }), {
      always: false,
    })
    const [recorded] = await allLines()
    const later = await dropAnswered('feb.csv', pay('Rewe', '2026-02-02 10:00:00', '-20.00'))
    const guess = lineOf(refOf(later, 0)).guess!
    // The name finds the merchant; the merchant's earlier line, of another text, gives the rest.
    expect(guess.merchant.value).toBe(REWE)
    expect(guess.category).toMatchObject({
      value: HOUSEHOLD,
      source: { kind: 'examples', count: 1, line_ids: [recorded!.id] },
    })
  })

  it('removing a kept file takes it off the device and leaves its transactions', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered('statement.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    await store.importSelected()
    store.dismissResult()
    await store.removeFile(file.id)
    expect(store.deviceFiles).toEqual([])
    expect(await w.staging.content(file.id)).toBeNull()
    expect(await allTransactions()).toHaveLength(1)
    expect(await allLines()).toHaveLength(1)
  })

  it('the first kept file asks the browser to keep its storage', async () => {
    // Without the API nothing fails.
    expect(navigator.storage).toBeUndefined()
    await drop('a.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    expect(store.files).toHaveLength(1)

    setActivePinia(createPinia())
    store = useImportStore()
    await store.load()
    const persist = vi.fn(async () => true)
    vi.stubGlobal('navigator', { ...navigator, storage: { persist } })
    const said = vi.spyOn(console, 'info').mockImplementation(() => {})
    await drop('b.csv', pay('Lidl', '2026-02-02 18:41:07', '-7.00'))
    await drop('c.csv', pay('Lidl', '2026-03-02 18:41:07', '-8.00'))
    expect(persist).toHaveBeenCalledTimes(1)
    expect(said).toHaveBeenCalledExactlyOnceWith(
      'The browser keeps the import files on this device.',
    )
  })

  it('a drop never waits for the browser to answer whether it keeps the storage', async () => {
    // Firefox asks Pavel first: the answer may never come while he looks at the review.
    const persist = vi.fn(() => new Promise<boolean>(() => {}))
    vi.stubGlobal('navigator', { ...navigator, storage: { persist } })
    await drop('a.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    await drop('b.csv', pay('Lidl', '2026-02-02 18:41:07', '-7.00'))
    expect(store.files.map((f) => f.name)).toEqual(['a.csv', 'b.csv'])
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('a refused batch still re-reads what the earlier batches wrote', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const start = new Date('2026-01-01T08:00:00.000Z').getTime()
    const wall = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19)
    const rows = Array.from({ length: 302 }, (_, i) =>
      pay('Lidl', wall(start + i * 7 * 60_000), `-${i + 1}.00`),
    )
    await dropAnswered('big.csv', ...rows)
    const real = w.transactions.writePlannedBatch.bind(w.transactions)
    let calls = 0
    vi.spyOn(w.transactions, 'writePlannedBatch').mockImplementation(async (...args) => {
      calls += 1
      if (calls === 2) throw new Error('disk full')
      return real(...args)
    })
    const reread = vi.spyOn(useTransactionsStore(), 'wroteMany')
    await expect(store.importSelected()).rejects.toThrow('disk full')
    expect(reread).toHaveBeenCalledExactlyOnceWith(false)
    expect(await allTransactions()).toHaveLength(151)
    expect(store.staged).toHaveLength(151)
    expect(store.error).toBe(
      '151 lines of 302 were imported; the other 151 were not imported and stay in the review: disk full',
    )
    expect(store.result).toBeNull()
  })

  it("a batch refused after one written: only the written batch keeps its files' part answers", async () => {
    await textRule('Lidl', GROCERIES)
    await liveRule({
      source: 'revolut-csv',
      account_id: null,
      pattern: { type: 'part', part: CURRENT },
      outcome: { account_id: REVOLUT },
    })
    await store.load()
    const start = new Date('2026-01-01T08:00:00.000Z').getTime()
    const wall = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19)
    const rows = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) =>
        pay('Lidl', wall(start + (from + i) * 7 * 60_000), `-${from + i + 1}.00`),
      )
    // Each file's opening continues the account's balance (STMT-03.22): 456.78 + 1.00 before
    // a.csv's first line, 456.78 + 152.00 before b.csv's.
    await holds(REVOLUT, 45778, '2026-01-01 07:00:00')
    await holds(REVOLUT, 60878, '2026-01-02 01:33:00')
    const a = await drop('a.csv', ...rows(0, 151))
    const b = await drop('b.csv', ...rows(151, 151))
    expect(store.files.map((f) => f.parts.map((p) => p.answer_source))).toEqual([
      ['balance'],
      ['balance'],
    ])
    const real = w.transactions.writePlannedBatch.bind(w.transactions)
    let calls = 0
    vi.spyOn(w.transactions, 'writePlannedBatch').mockImplementation(async (...args) => {
      calls += 1
      if (calls === 2) throw new Error('disk full')
      return real(...args)
    })
    await expect(store.importSelected()).rejects.toThrow('disk full')
    // The first batch took a.csv's lines; b.csv's stayed, and keep no answer.
    expect(store.staged.every((l) => l.file_id === b.id)).toBe(true)
    // a.csv left the review (all its lines went in): read the column itself.
    const stored = await w.stagingDb.exec<{ id: string; kept_answers: string }>(
      'SELECT id, kept_answers FROM import_staged_files',
    )
    const kept = Object.fromEntries(stored.map((r) => [r.id, JSON.parse(r.kept_answers)]))
    expect(kept[a.id]).toEqual({
      [CURRENT]: { answer: { account_id: REVOLUT }, source: 'balance' },
    })
    expect(kept[b.id]).toEqual({})
  })

  it('a line whose row was deleted since the review stays staged and is named', async () => {
    await textRule('Lidl', GROCERIES)
    const mine = await myRow(-1250, '2026-01-05 15:30:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    const ref = refOf(file, 0)
    await store.decide(ref, { kind: 'pick', transaction_id: mine.id })
    // A sync deletes the row after Import was pressed, before its batch is written.
    const real = w.transactions.writePlannedBatch.bind(w.transactions)
    vi.spyOn(w.transactions, 'writePlannedBatch').mockImplementationOnce(async (...args) => {
      await w.transactions.softDelete(mine.id)
      return real(...args)
    })
    const result = await store.importSelected()
    expect(result.created).toBe(1)
    expect(store.refused).toEqual([ref])
    expect(store.staged.map((l) => l.ref)).toEqual([ref])
  })

  it('a ticked line refused because its row was deleted while Import wrote comes back unticked', async () => {
    await textRule('Lidl', GROCERIES)
    const typed = await myRow(-1234, '2026-01-02 18:41:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    const ref = refOf(file, 0)
    expect(lineOf(ref)).toMatchObject({ group: 'adds', ticked: true })
    const real = w.transactions.writePlannedBatch.bind(w.transactions)
    vi.spyOn(w.transactions, 'writePlannedBatch').mockImplementationOnce(async (...args) => {
      await w.transactions.softDelete(typed.id)
      return real(...args)
    })
    expect((await store.importSelected()).created).toBe(1)
    expect(store.refused).toEqual([ref])
    // It would now be a transaction of its own, which Pavel did not tick.
    expect(lineOf(ref)).toMatchObject({ group: 'new', ticked: false })
    store.dismissResult()
    expect((await store.importSelected()).created).toBe(0)
    expect(store.staged.map((l) => l.ref)).toEqual([ref])
    expect(store.lineMark(ref)).toBe('refused')
    // Ticked and imported, it leaves staging, and its mark with it.
    await store.setTicked([ref], true)
    expect((await store.importSelected()).created).toBe(1)
    expect(store.staged).toEqual([])
    expect(store.refused).toEqual([])
  })

  it('a line refused at the last Import, ignored, stays in the review as ignored earlier without its mark', async () => {
    await textRule('Lidl', GROCERIES)
    const typed = await myRow(-1234, '2026-01-02 18:41:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    const ref = refOf(file, 0)
    const real = w.transactions.writePlannedBatch.bind(w.transactions)
    vi.spyOn(w.transactions, 'writePlannedBatch').mockImplementationOnce(async (...args) => {
      await w.transactions.softDelete(typed.id)
      return real(...args)
    })
    await store.importSelected()
    store.dismissResult()
    expect(store.lineMark(ref)).toBe('refused')
    await store.setTicked([ref], true)
    await store.ignoreSelected()
    expect(lineOf(ref)).toMatchObject({ group: 'seen', why: 'Ignored earlier.' })
    expect(store.refused).toEqual([])
    expect(store.lineMark(ref)).toBeNull()
  })

  it('a line held back by a later Import is named beside the one held back before', async () => {
    await textRule('Lidl', GROCERIES)
    const first = await myRow(-1234, '2026-01-02 18:41:00')
    const second = await myRow(-500, '2026-01-03 10:00:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:05', '-5.00'),
    )
    const [a, b] = [refOf(file, 0), refOf(file, 1)]
    await store.setTicked([b], false)
    await w.transactions.softDelete(first.id)
    await store.importSelected()
    expect(store.changedSince).toEqual([a])
    store.dismissResult()
    // Pavel ticks the other line; its row too is deleted elsewhere before Import.
    await store.setTicked([b], true)
    await w.transactions.softDelete(second.id)
    await store.importSelected()
    expect([...store.changedSince].sort()).toEqual([a, b].sort())
    expect([store.lineMark(a), store.lineMark(b)]).toEqual(['changed_since', 'changed_since'])
  })

  it('a commit keeps the marks of the lines it does not take, and drops those it takes', async () => {
    await textRule('Lidl', GROCERIES)
    await textRule('nahkauf', HOUSEHOLD)
    const typed = await myRow(-1234, '2026-01-02 18:41:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('nahkauf', '2026-01-04 12:00:00', '-11.99'),
    )
    const [changed, other] = [refOf(file, 0), refOf(file, 1)]
    await store.setTicked([other], false)
    await w.transactions.softDelete(typed.id)
    await store.importSelected()
    expect(store.changedSince).toEqual([changed])
    store.dismissResult()
    // Ignore selected with nothing ticked writes nothing: the mark stays.
    await store.ignoreSelected()
    expect(store.changedSince).toEqual([changed])
    // Save now of another line takes only that line: the mark stays.
    await store.saveNow(other, editOf(lineOf(other), HOUSEHOLD), {
      always: false,
    })
    expect(store.staged.map((l) => l.ref)).toEqual([changed])
    expect(store.changedSince).toEqual([changed])
    expect(lineOf(changed).ticked).toBe(false)
    // Ignore selected over the marked line takes it: its mark goes, though it stays in the review
    // as ignored earlier.
    await store.setTicked([changed], true)
    await store.ignoreSelected()
    expect(store.staged.map((l) => l.ref)).toEqual([changed])
    expect(lineOf(changed).why).toBe('Ignored earlier.')
    expect(store.changedSince).toEqual([])
    expect(store.lineMark(changed)).toBeNull()
  })

  // ---------- fix round 1 ----------

  /** A bank line of `type` (a fee, a tax) that no category rule or example covers. */
  const charge = (type: string, text: string, day: string, amount: string) =>
    row({
      Type: type,
      Description: text,
      'Started Date': `${day} 01:00:00`,
      'Completed Date': `${day} 01:00:00`,
      Amount: amount,
    })

  for (const [answer, type, text, category] of [
    ['fee', 'Fee', 'Premium plan fee', FEES],
    ['tax', 'Tax', 'Withholding tax', TAXES],
  ] as const) {
    it(`Always keeps a ${answer} line in the ${answer} category, and the other line follows it`, async () => {
      await liveRule({
        source: null,
        account_id: null,
        pattern: { type: answer },
        outcome: { category_id: category },
      })
      await store.load()
      const file = await dropAnswered(
        'jan.csv',
        charge(type, text, '2026-01-02', '-7.99'),
        charge(type, text, '2026-02-02', '-7.99'),
      )
      const [first, second] = [refOf(file, 0), refOf(file, 1)]
      expect(lineOf(second)).toMatchObject({ group: 'waits', missing: ['category'] })
      await store.keep(first, editOf(lineOf(first), category), { always: true })
      const followed = lineOf(second).proposal
      if (followed?.action !== 'create') throw new Error('no create proposal')
      expect(followed.input.categories.map((c) => c.category_id)).toEqual([category])
      expect(lineOf(second)).toMatchObject({ missing: [] })
      const staged = (await w.staging.value<ImportRuleInput[]>('rules'))!
      expect(staged.filter((r) => r.pattern.type === 'text')).toEqual([
        {
          source: null,
          account_id: null,
          pattern: { type: 'text', text, prefix: false, kind: null, sign: null },
          outcome: { category_id: category },
        },
      ])
    })
  }

  it('an edit with no category gives the other line none and stages no rule', async () => {
    const file = await dropAnswered(
      'jan.csv',
      pay('nahkauf', '2026-01-02 12:00:00', '-11.99'),
      pay('nahkauf', '2026-01-09 12:00:00', '-4.20'),
    )
    const [first, second] = [refOf(file, 0), refOf(file, 1)]
    const edit = editOf(lineOf(first), HOUSEHOLD, { categories: [] })
    await store.keep(first, edit, { always: true })
    // Nothing replaces the second line's "To sort": it keeps no edit, and lacks its category.
    expect(store.staged.find((l) => l.ref === second)!.choice).toBeNull()
    expect(lineOf(second).missing).toEqual(['category'])
    const staged = (await w.staging.value<ImportRuleInput[]>('rules'))!
    expect(staged.some((r) => r.pattern.type === 'text')).toBe(false)
  })

  /** Probe 1: an opening income of 100.00, then three lines printing 87.66, 82.66 and 76.66. */
  async function probe() {
    await textRule('Lidl', GROCERIES)
    const opening = moneyAmount(10000, 2, 'EUR')
    await myRow(10000, '2025-12-31 12:00:00', {
      account_id__from: null,
      account_id__to: REVOLUT,
      categories: [{ category_id: INTEREST, amount__from: opening, amount__to: opening }],
    })
    await store.load()
    return dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 10:00:00', '-12.34', { Balance: '87.66' }),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00', { Balance: '82.66' }),
      pay('Lidl', '2026-01-04 10:00:00', '-6.00', { Balance: '76.66' }),
    )
  }
  const eurOf = (cents: number) => moneyAmount(cents, 2, 'EUR')

  it('checks the balances before Import, and after it over the lines that Import read', async () => {
    const file = await probe()
    expect(store.review!.before).toEqual([
      expect.objectContaining({
        model: 'per_line',
        account_ids: [REVOLUT],
        app: eurOf(10000),
        statement: eurOf(10000),
      }),
    ])
    await store.setTicked([refOf(file, 1)], false)
    const result = await store.importSelected()
    // Through the file's last line: the app holds 81.66 (the unticked 5.00 waits), the bank 76.66.
    expect(result.after).toEqual([
      expect.objectContaining({
        model: 'per_line',
        account_ids: [REVOLUT],
        app: eurOf(8166),
        statement: eurOf(7666),
        waiting: [refOf(file, 1)],
      }),
    ])
  })

  it('TZ-13.4 a line booked at 00:00 UTC, a date only, still counts before a later line of its day', async () => {
    await textRule('Lidl', GROCERIES)
    await textRule('Insurance', GROCERIES)
    const opening = moneyAmount(10000, 2, 'EUR')
    await myRow(10000, '2025-12-31 12:00:00', {
      account_id__from: null,
      account_id__to: REVOLUT,
      categories: [{ category_id: INTEREST, amount__from: opening, amount__to: opening }],
    })
    await store.load()
    await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 10:00:00', '-12.34', { Balance: '87.66' }),
      // 01:00 in Berlin is 00:00 UTC: booked with no time of day, before the 09:00 payment.
      pay('Insurance', '2026-01-04 01:00:00', '-10.00', { Balance: '77.66' }),
      pay('Lidl', '2026-01-04 09:00:00', '-6.00', { Balance: '71.66' }),
    )
    const result = await store.importSelected()
    expect(result.after).toEqual([
      expect.objectContaining({ app: eurOf(7166), statement: eurOf(7166) }),
    ])
    const debit = (await held.transactions!.list()).find(
      (t) => t.amount__from.value === 1000 && t.account_id__from === REVOLUT,
    )
    expect(debit?.transaction_at_source).toBe('date')
  })

  it('Import gives a row of mine with a date only the bank’s time, source bank', async () => {
    const mine = await myRow(-1234, '2026-01-02 12:00:00', { transaction_at_source: 'date' })
    await store.load()
    await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    await store.importSelected()
    const row = (await w.transactions.list()).find((t) => t.id === mine.id)!
    expect(row.transaction_at).toEqual(momentFromWallSeconds('2026-01-02', '18:41:07', BERLIN))
    expect(row.transaction_at_source).toBe('bank')
    expect(await allTransactions()).toHaveLength(1)
  })

  it('mints the stamp when Import is pressed, not when the review was built', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T09:00:00.000Z'))
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 10:00:00', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    // A tick builds nothing: the review is still the one built at 09:00.
    await store.setTicked([refOf(file, 1)], false)
    vi.setSystemTime(new Date('2026-12-01T09:30:00.000Z'))
    await store.ignoreSelected()
    expect((await allLines()).map((l) => l.created_at_utc.toISOString())).toEqual([
      '2026-12-01T09:30:00.000Z',
    ])
    vi.setSystemTime(new Date('2026-12-01T10:15:00.000Z'))
    await store.setTicked([refOf(file, 1)], true)
    vi.setSystemTime(new Date('2026-12-01T10:30:00.000Z'))
    const result = await store.importSelected()
    expect(result.stamp).toBe('2026-12-01T10:30:00.000Z')
    expect((await allTransactions()).map((t) => t.created_at_utc.toISOString())).toEqual([
      '2026-12-01T10:30:00.000Z',
    ])
  })

  it('keeps with each file the lines that left it unrecorded at an Import', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const seen = pay('Lidl', '2026-01-02 18:41:07', '-12.34')
    await dropAnswered('jan.csv', seen)
    await store.importSelected()
    store.dismissResult()
    const [recorded] = await allLines()
    const later = await drop(
      'jan-feb.csv',
      seen,
      pay('Lidl', '2026-02-01 10:00:00', '-9.00'),
      pay('Lidl', '2026-02-02 10:00:00', '-3.00'),
    )
    await store.setTicked([refOf(later, 2)], false)
    await store.importSelected()
    // The seen line left staging unrecorded: its file still remembers the line it left as.
    const kept = (await w.staging.files()).find((f) => f.id === later.id)!
    expect(kept.left_lines).toContain(recorded!.id)
    expect(store.staged.map((l) => l.ref)).toEqual([refOf(later, 2)])
  })

  /** A made-up account PDF booking Lidl −12.34 on `date` ('Jan 5, 2026'). */
  const pdfOf = (name: string, date: string) => {
    mocks.pdfjs = fakePdfjs([
      accountPage([
        pdfRow(date, 'Lidl', { out: '€12.34', balance: '€456.78', sub: ['Card: ******1234'] }),
      ]),
    ])
    return new File([new TextEncoder().encode(`%PDF-1.7\n${name}`)], name, {
      type: 'application/pdf',
    })
  }
  const PDF_CURRENT = 'revolut-pdf|Current|EUR|'
  const pendingLidl = pay('Lidl', '2026-01-02 18:41:07', '-12.34', {
    State: 'PENDING',
    'Completed Date': '',
    Balance: '',
  })

  it("reads the lines recorded up to pendingDays after the files' last day", async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    // The booked line, imported first from the account PDF.
    await store.addFiles([pdfOf('statement.pdf', 'Jan 5, 2026')])
    await store.answerPart(store.files[0]!.id, PDF_CURRENT, { account_id: REVOLUT })
    await store.importSelected()
    store.dismissResult()
    const [booked] = await allLines()
    // An older export holds the same payment while it was pending, three days before.
    const older = await dropAnswered('older.csv', pendingLidl)
    expect(lineOf(refOf(older, 0)).proposal).toMatchObject({
      action: 'replace',
      line_id: booked!.id,
    })
  })

  it("reads the lines recorded up to pendingDays before the files' first day", async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropAnswered('pending.csv', pendingLidl)
    await store.importSelected()
    store.dismissResult()
    const [pending] = await allLines()
    expect(pending!.state).toBe('pending')
    // The account PDF books it three days later.
    await store.addFiles([pdfOf('statement.pdf', 'Jan 5, 2026')])
    const pdf = store.files.find((f) => f.name === 'statement.pdf')!
    await store.answerPart(pdf.id, PDF_CURRENT, { account_id: REVOLUT })
    expect(lineOf(refOf(pdf, 0)).proposal).toMatchObject({
      action: 'complete',
      transaction_id: pending!.transaction_id,
    })
  })

  /** A made-up account PDF booking Lidl −12.34 twice, on 5 Jan and on 6 Jan 2026. */
  const twoLidlPdf = (name: string) => {
    mocks.pdfjs = fakePdfjs([
      accountPage([
        pdfRow('Jan 5, 2026', 'Lidl', {
          out: '€12.34',
          balance: '€456.78',
          sub: ['Card: ******1234'],
        }),
        pdfRow('Jan 6, 2026', 'Lidl', {
          out: '€12.34',
          balance: '€444.44',
          sub: ['Card: ******1234'],
        }),
      ]),
    ])
    return new File([new TextEncoder().encode(`%PDF-1.7\n${name}`)], name, {
      type: 'application/pdf',
    })
  }
  const completedBy = (line: ReviewLine) =>
    line.choices.flatMap((c) => (c.kind === 'completed_by' ? [c] : []))
  const lidlOn = (day: string) => ({
    account_id: REVOLUT,
    day,
    time: null,
    amount: moneyAmount(-1234, 2, 'EUR'),
    text: 'Lidl',
  })

  it('words each recorded completed line a pending line may be: day, amount, account, text', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    await store.addFiles([twoLidlPdf('statement.pdf')])
    await store.answerPart(store.files[0]!.id, PDF_CURRENT, { account_id: REVOLUT })
    await store.importSelected()
    store.dismissResult()
    const booked = (await allLines()).sort(
      (a, b) => a.line_at_utc.getTime() - b.line_at_utc.getTime(),
    )
    expect(booked).toHaveLength(2)
    // An older export holds the payment while it was pending: either booked line may be it.
    const older = await dropAnswered('older.csv', pendingLidl)
    const pending = lineOf(refOf(older, 0))
    expect(pending).toMatchObject({ group: 'waits', reason: 'pending_completed', candidates: [] })
    const choices = completedBy(pending)
    expect(choices.map((c) => ('line_id' in c ? c.line_id : null)).sort()).toEqual(
      booked.map((l) => l.id).sort(),
    )
    expect(booked.map((l) => store.completedByLine({ line_id: l.id }))).toEqual([
      { ref: null, line_id: booked[0]!.id, ...lidlOn('2026-01-05') },
      { ref: null, line_id: booked[1]!.id, ...lidlOn('2026-01-06') },
    ])
  })

  it('words each staged completed line a pending line may be, and the time a CSV line gives', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const older = await dropAnswered('older.csv', pendingLidl)
    await store.addFiles([twoLidlPdf('statement.pdf')])
    const pdf = store.files.find((f) => f.name === 'statement.pdf')!
    await store.answerPart(pdf.id, PDF_CURRENT, { account_id: REVOLUT })
    const pending = lineOf(refOf(older, 0))
    expect(pending).toMatchObject({ group: 'waits', reason: 'pending_completed' })
    expect(completedBy(pending).map((c) => store.completedByLine(c))).toEqual([
      { ref: refOf(pdf, 0), line_id: null, ...lidlOn('2026-01-05') },
      { ref: refOf(pdf, 1), line_id: null, ...lidlOn('2026-01-06') },
    ])
    // A CSV line gives its Started time; a ref or id the review does not hold gives nothing.
    expect(store.completedByLine({ ref: refOf(older, 0) })).toEqual({
      ref: refOf(older, 0),
      line_id: null,
      ...lidlOn('2026-01-02'),
      time: '18:41:07',
    })
    expect(store.completedByLine({ ref: 'nowhere:0' })).toBeNull()
    expect(
      store.completedByLine({ line_id: asUuid('0194a000-0000-7000-8000-0000000000ff') }),
    ).toBeNull()
  })

  it('words a recorded CSV line with its Started time and the amount net of its fee', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const line = pay('Lidl', '2026-01-02 18:41:07', '-12.34', { Fee: '0.20' })
    const jan = await dropAnswered('jan.csv', line)
    await store.answerPrompt({ kind: 'fee' }, FEES)
    await store.importSelected()
    store.dismissResult()
    const [recorded] = await allLines()
    // The same file dropped again (it takes its kept row): the review is built over the recorded line.
    await store.addFiles([fileOf('again.csv', csv(line))])
    const worded = { account_id: REVOLUT, day: '2026-01-02', time: '18:41:07', text: 'Lidl' }
    expect(store.completedByLine({ line_id: recorded!.id })).toEqual({
      ref: null,
      line_id: recorded!.id,
      ...worded,
      amount: moneyAmount(-1254, 2, 'EUR'),
    })
    // The staged line too is worded with what its account moved by, net of its fee.
    await store.answerPart(jan.id, CURRENT, { account_id: REVOLUT })
    expect(store.completedByLine({ ref: refOf(jan, 0) })).toEqual({
      ref: refOf(jan, 0),
      line_id: null,
      ...worded,
      amount: moneyAmount(-1254, 2, 'EUR'),
    })
  })

  it('Save now and Ignore selected leave the lines they do not commit staged', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const seen = pay('Lidl', '2026-01-02 18:41:07', '-12.34')
    await dropAnswered('jan.csv', seen)
    await store.importSelected()
    store.dismissResult()
    const later = await drop(
      'jan-feb.csv',
      seen,
      pay('nahkauf', '2026-02-01 10:00:00', '-9.00'),
      pay('Lidl', '2026-02-02 10:00:00', '-3.00'),
    )
    const [old, saved, ignored] = [0, 1, 2].map((i) => refOf(later, i))
    expect(lineOf(old!).group).toBe('seen')
    await store.saveNow(saved!, editOf(lineOf(saved!), HOUSEHOLD), {
      always: false,
    })
    expect(store.staged.map((l) => l.ref)).toEqual([old, ignored])
    await store.ignoreSelected()
    // The seen line, not offered, leaves only with Import selected or Import all as is; the
    // ignored one stays too, as ignored earlier (design §9.5).
    expect(store.staged.map((l) => l.ref)).toEqual([old, ignored])
    expect(lineOf(ignored!).why).toBe('Ignored earlier.')
  })

  it("a part's answer and its rule are staged together or not at all", async () => {
    const file = await drop('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    vi.spyOn(w.staging, 'valueIn').mockRejectedValueOnce(new Error('disk full'))
    await expect(store.answerPart(file.id, CURRENT, { account_id: REVOLUT })).rejects.toThrow(
      'disk full',
    )
    expect((await reloaded()).files[0]!.parts[0]!.answer).toBeNull()
    expect(await w.staging.value('rules')).toBeNull()
  })

  it('a kept edit and its Always rule are staged together or not at all', async () => {
    const file = await dropAnswered('jan.csv', pay('nahkauf', '2026-01-02 12:00:00', '-11.99'))
    const ref = refOf(file, 0)
    const before = await w.staging.value<ImportRuleInput[]>('rules')
    vi.spyOn(w.staging, 'valueIn').mockRejectedValueOnce(new Error('disk full'))
    await expect(store.keep(ref, editOf(lineOf(ref), HOUSEHOLD), { always: true })).rejects.toThrow(
      'disk full',
    )
    expect((await reloaded()).staged[0]!.choice).toBeNull()
    expect(await w.staging.value('rules')).toEqual(before)
  })

  it('a drop is staged whole or not at all, and keeps what was received', async () => {
    await store.receiveShared([fileOf('a.csv', csv(pay('Lidl', '2026-01-02 18:41:07', '-12.34')))])
    const received = store.received
    const real = w.staging.addFileIn.bind(w.staging)
    let calls = 0
    vi.spyOn(w.staging, 'addFileIn').mockImplementation(async (...args) => {
      calls += 1
      if (calls === 2) throw new Error('disk full')
      return real(...args)
    })
    await expect(
      store.addFiles([
        fileOf('b.csv', csv(pay('Lidl', '2026-02-02 18:41:07', '-7.00'))),
        fileOf('c.csv', csv(pay('Lidl', '2026-03-02 18:41:07', '-8.00'))),
      ]),
    ).rejects.toThrow('disk full')
    expect((await w.staging.keptFiles()).map((f) => f.name)).toEqual(['a.csv'])
    expect(store.received).toEqual(received)
    expect(store.files.map((f) => f.name)).toEqual(['a.csv'])
  })

  it("says what happened when a batch's staging step fails", async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 10:00:00', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    vi.spyOn(w.staging, 'transaction').mockRejectedValueOnce(new Error('quota exceeded'))
    await expect(store.importSelected()).rejects.toThrow('quota exceeded')
    expect(store.error).toBe(
      'All 2 lines were imported; they could not be taken out of the review, where they show as seen before until the next Import: quota exceeded',
    )
    // The batch is written but missing from the record: Undo is not offered for part of it.
    expect(store.canUndo).toBe(false)
    expect(store.undoBlocked).toBe(UNDO_INCOMPLETE)
    expect(await allTransactions()).toHaveLength(2)
    expect([0, 1].map((i) => lineOf(refOf(file, i)).group)).toEqual(['seen', 'seen'])
    // The next Import takes them out and writes nothing again.
    await store.importSelected()
    expect(store.staged).toEqual([])
    expect(await allTransactions()).toHaveLength(2)
  })

  it('Import all as is also plans over the rows as they are when it is pressed', async () => {
    await textRule('Lidl', GROCERIES)
    const typed = await myRow(-1234, '2026-01-02 18:41:00')
    const gone = await myRow(-500, '2026-01-03 10:00:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Rewe', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:05', '-5.00'),
    )
    const [rewe, lidl] = [refOf(file, 0), refOf(file, 1)]
    expect(lineOf(rewe)).toMatchObject({
      group: 'adds',
      proposal: { action: 'add', transaction_id: typed.id, patch: { merchant_id: REWE } },
    })
    expect(lineOf(lidl)).toMatchObject({ group: 'adds', proposal: { transaction_id: gone.id } })
    await w.transactions.update(typed.id, { merchant_id: ZARA })
    await w.transactions.softDelete(gone.id)
    const result = await store.importAllAsIs()
    expect((await w.transactions.findById(typed.id))!.merchant_id).toBe(ZARA)
    // The Lidl line would now be a transaction of its own: it stays, named.
    expect(result).toMatchObject({ added: 1, created: 0 })
    expect(store.changedSince).toEqual([lidl])
    expect(store.staged.map((l) => l.ref)).toEqual([lidl])
  })

  it('a row edited between the review and Import keeps its edit, and the line follows the review built again', async () => {
    await textRule('Lidl', GROCERIES)
    const typed = await myRow(-1234, '2026-01-02 18:41:00')
    const moved = await myRow(-500, '2026-01-03 10:00:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Rewe', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:05', '-5.00'),
    )
    const [rewe, lidl] = [refOf(file, 0), refOf(file, 1)]
    expect(lineOf(rewe)).toMatchObject({
      group: 'adds',
      proposal: { action: 'add', transaction_id: typed.id, patch: { merchant_id: REWE } },
    })
    expect(lineOf(lidl)).toMatchObject({ group: 'adds', proposal: { transaction_id: moved.id } })
    // Elsewhere (another tab, a sync) the rows change after the review was built.
    await w.transactions.update(typed.id, { merchant_id: ZARA })
    const fifty = moneyAmount(5000, 2, 'EUR')
    await w.transactions.update(moved.id, {
      amount__from: fifty,
      amount__to: fifty,
      categories: [{ category_id: GROCERIES, amount__from: fifty, amount__to: fifty }],
    })
    const result = await store.importSelected()
    expect((await w.transactions.findById(typed.id))!.merchant_id).toBe(ZARA)
    // The Lidl line no longer meets its row: it would be a transaction of its own, which Pavel
    // has not seen, so it stays and is named.
    expect(result).toMatchObject({ added: 1, created: 0 })
    expect(store.changedSince).toEqual([lidl])
    expect(store.staged.map((l) => l.ref)).toEqual([lidl])
    expect(lineOf(lidl)).toMatchObject({ group: 'new', proposal: { action: 'create' } })
    expect((await w.transactions.findById(moved.id))!.description__auto).toBeNull()
    expect(await allTransactions()).toHaveLength(2)
  })

  // ---------- fix round 2 ----------

  it('Save now and Ignore selected beside an unreadable file leave it in the review, unmarked, until Discard', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('nahkauf', '2026-01-02 12:00:00', '-11.99'),
      pay('Lidl', '2026-01-03 12:00:00', '-3.00'),
    )
    await drop('bad.csv', '"Card Payment,Current')
    const bad = store.files.find((f) => f.name === 'bad.csv')!
    expect(bad).toMatchObject({ note: 'Not readable', lines: 0 })
    const ref = refOf(file, 0)
    await store.saveNow(ref, editOf(lineOf(ref), HOUSEHOLD), {
      always: false,
    })
    await store.ignoreSelected()
    // The ignored line stays in the review (design §9.5), so its file does too.
    expect(store.staged.map((l) => l.ref)).toEqual([refOf(file, 1)])
    expect(store.files.map((f) => f.name)).toEqual(['jan.csv', 'bad.csv'])
    expect(store.deviceFiles.find((f) => f.id === bad.id)!.imported_at).toBeNull()
    await store.discard()
    expect(store.deviceFiles.map((f) => f.name)).toEqual(['jan.csv'])
  })

  it("names a kept file's note in the files on this device, after its Import and a reload", async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropAnswered('jan.csv', pay('Lidl', '2026-01-03 12:00:00', '-3.00'))
    await drop('bad.csv', '"Card Payment,Current')
    await store.addFiles([fileOf('notes.txt', 'a shopping list, not a statement', 'text/plain')])
    const notes = (from = store) =>
      Object.fromEntries(from.deviceFiles.map((f) => [f.name, f.note]))
    const expected = { 'jan.csv': null, 'bad.csv': 'Not readable', 'notes.txt': 'Not recognised' }
    expect(notes()).toEqual(expected)
    // Import marks the files with no line imported: they leave the review, not the device.
    await store.importSelected()
    store.dismissResult()
    expect(store.files).toEqual([])
    expect(notes()).toEqual(expected)
    expect(notes(await reloaded())).toEqual(expected)
  })

  it('a line whose picked row was deleted before Import stays staged and is named', async () => {
    await textRule('Lidl', GROCERIES)
    const mine = await myRow(-1250, '2026-01-05 15:30:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    const [picked, plain] = [refOf(file, 0), refOf(file, 1)]
    await store.decide(picked, { kind: 'pick', transaction_id: mine.id })
    expect(lineOf(picked)).toMatchObject({ group: 'adds', proposal: { transaction_id: mine.id } })
    // Deleted elsewhere (another tab, a sync) after Pavel picked it.
    await w.transactions.softDelete(mine.id)
    const result = await store.importSelected()
    // The line whose proposal did not change goes in.
    expect(result).toMatchObject({ created: 1, added: 0 })
    expect(store.changedSince).toEqual([picked])
    expect(store.staged.map((l) => l.ref)).toEqual([picked])
    expect((await allLines()).map((l) => l.state)).toEqual(['imported'])
    expect(plain).not.toBe(picked)
  })

  it('a ticked line adding to a row deleted before Import stays staged, is named and unticked, and goes in once ticked', async () => {
    await textRule('Lidl', GROCERIES)
    const typed = await myRow(-1234, '2026-01-02 18:41:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    const [adds, plain] = [refOf(file, 0), refOf(file, 1)]
    expect(lineOf(adds)).toMatchObject({
      group: 'adds',
      ticked: true,
      proposal: { action: 'add', transaction_id: typed.id },
    })
    await w.transactions.softDelete(typed.id)
    const result = await store.importSelected()
    expect(result).toMatchObject({ created: 1, added: 0 })
    expect(store.changedSince).toEqual([adds])
    expect(store.staged.map((l) => l.ref)).toEqual([adds])
    expect(plain).not.toBe(adds)
    // New is ticked by default, but Pavel has not seen it as it is now: it comes back unticked.
    expect(lineOf(adds)).toMatchObject({
      group: 'new',
      ticked: false,
      proposal: { action: 'create' },
    })
    // "Review the 1 that waits": back in the review, the line is still named and unticked.
    store.dismissResult()
    expect(store.phase).toBe('review')
    expect(store.changedSince).toEqual([adds])
    expect(store.lineMark(adds)).toBe('changed_since')
    expect(store.lineMark(plain)).toBeNull()
    expect(lineOf(adds).ticked).toBe(false)
    // He ticks it: the mark stays until the next Import, which takes it and clears the mark.
    await store.setTicked([adds], true)
    expect(lineOf(adds).ticked).toBe(true)
    expect(store.lineMark(adds)).toBe('changed_since')
    const again = await store.importSelected()
    expect(again.created).toBe(1)
    expect(store.changedSince).toEqual([])
    expect(store.lineMark(adds)).toBeNull()
    expect(store.staged).toEqual([])
  })

  it('a line held back as changed stays unticked after a reload, until Pavel ticks it', async () => {
    await textRule('Lidl', GROCERIES)
    const typed = await myRow(-1234, '2026-01-02 18:41:00')
    await store.load()
    const file = await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    const ref = refOf(file, 0)
    await w.transactions.softDelete(typed.id)
    await store.importSelected()
    expect(store.changedSince).toEqual([ref])
    const again = await reloaded()
    expect(again.review!.lines.find((l) => l.ref === ref)).toMatchObject({
      group: 'new',
      ticked: false,
    })
  })

  it('"Import all as is" takes a line held back as changed once Pavel has seen it, ticked or not', async () => {
    await textRule('Lidl', GROCERIES)
    const typed = await myRow(-1234, '2026-01-02 18:41:00')
    await store.load()
    const file = await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    const ref = refOf(file, 0)
    await w.transactions.softDelete(typed.id)
    await store.importAllAsIs()
    expect(store.changedSince).toEqual([ref])
    store.dismissResult()
    expect(lineOf(ref)).toMatchObject({ group: 'new', ticked: false })
    // Import all as is takes every complete line of New without a tick, this one too now.
    expect(store.allAsIsCounts.total).toBe(1)
    const again = await store.importAllAsIs()
    expect(again.created).toBe(1)
    expect(store.changedSince).toEqual([])
  })

  it('Discard clears the lines named as changed and as refused', async () => {
    await textRule('Lidl', GROCERIES)
    const typed = await myRow(-1234, '2026-01-02 18:41:00')
    const mine = await myRow(-1250, '2026-01-05 15:30:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    const [adds, picked] = [refOf(file, 0), refOf(file, 1)]
    await store.decide(picked, { kind: 'pick', transaction_id: mine.id })
    await w.transactions.softDelete(typed.id)
    // A sync deletes the picked row after Import was pressed, before its batch is written.
    const real = w.transactions.writePlannedBatch.bind(w.transactions)
    vi.spyOn(w.transactions, 'writePlannedBatch').mockImplementationOnce(async (...args) => {
      await w.transactions.softDelete(mine.id)
      return real(...args)
    })
    await store.importSelected()
    expect(store.changedSince).toEqual([adds])
    expect(store.refused).toEqual([picked])
    store.dismissResult()
    expect(store.changedSince).toEqual([adds])
    expect(store.refused).toEqual([picked])
    expect(store.lineMark(picked)).toBe('refused')
    await store.discard()
    expect(store.changedSince).toEqual([])
    expect(store.refused).toEqual([])
    expect(store.lineMark(adds)).toBeNull()
  })

  it('a line that would add to another row than the one shown stays staged and is named', async () => {
    await textRule('Lidl', GROCERIES)
    const shown = await myRow(-1234, '2026-01-02 18:41:00')
    await store.load()
    const file = await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    const ref = refOf(file, 0)
    expect(lineOf(ref)).toMatchObject({
      group: 'adds',
      proposal: { action: 'add', transaction_id: shown.id },
    })
    // Elsewhere, Pavel moves that row to the evening and types the payment again at its minute.
    await w.transactions.update(shown.id, {
      transaction_at: momentFromWallSeconds('2026-01-02', '21:00:00', BERLIN),
    })
    const other = await myRow(-1234, '2026-01-02 18:41:00')
    await store.importSelected()
    expect(store.changedSince).toEqual([ref])
    expect(lineOf(ref)).toMatchObject({ proposal: { action: 'add', transaction_id: other.id } })
    expect((await w.transactions.findById(other.id))!.description__auto).toBeNull()
  })

  // ---------- fix round 3 ----------

  for (const button of ['importSelected', 'importAllAsIs'] as const) {
    it(`${button}: a waiting line the rebuild would take stays staged and is named; a line taken as shown goes in`, async () => {
      await textRule('Lidl', GROCERIES)
      const typed = await myRow(-1234, '2026-01-02 09:00:00')
      await store.load()
      const file = await dropAnswered(
        'jan.csv',
        pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
        pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
      )
      const [waiting, taken] = [refOf(file, 0), refOf(file, 1)]
      expect(lineOf(waiting)).toMatchObject({
        group: 'waits',
        reason: 'same_day_far',
        ticked: false,
      })
      expect(lineOf(waiting).proposal).toMatchObject({ action: 'create' })
      expect(lineOf(taken)).toMatchObject({ group: 'new', ticked: true })
      // The row it waited for is deleted elsewhere, or by a sync, before Import is pressed: the
      // rebuild makes the line New, ticked by default, with the same proposal.
      await w.transactions.softDelete(typed.id)
      const result = await store[button]()
      expect(result.created).toBe(1)
      expect(store.changedSince).toEqual([waiting])
      expect(store.staged.map((l) => l.ref)).toEqual([waiting])
      // New, ticked by default, but not as Pavel saw it: unticked until he ticks it.
      expect(lineOf(waiting)).toMatchObject({ group: 'new', ticked: false })
    })
  }

  it('STAGE-08.19 MATCH-14.12 an edit kept with no category is never followed by other lines nor kept as a rule, and both lines wait', async () => {
    const file = await dropAnswered(
      'jan.csv',
      pay('nahkauf', '2026-01-02 12:00:00', '-11.99'),
      pay('nahkauf', '2026-01-09 12:00:00', '-4.20'),
    )
    const [first, second] = [refOf(file, 0), refOf(file, 1)]
    await store.keep(first, editOf(lineOf(first), null, { description__user: 'bread' }), {
      always: true,
    })
    // His own line keeps his edit, with no category.
    expect(
      store.staged
        .find((l) => l.ref === first)!
        .choice?.edit?.input.categories.map((c) => c.category_id),
    ).toEqual([null])
    expect(store.staged.find((l) => l.ref === second)!.choice).toBeNull()
    expect(lineOf(second)).toMatchObject({ group: 'waits', missing: ['category'] })
    const staged = (await w.staging.value<ImportRuleInput[]>('rules')) ?? []
    expect(staged.some((r) => r.pattern.type === 'text')).toBe(false)
    await store.importAllAsIs()
    expect(store.staged.map((l) => l.ref)).toEqual([first, second])
    expect(lineOf(first)).toMatchObject({ group: 'waits', missing: ['category'] })
  })

  it('shared files are staged as a drop stages them and named as received', async () => {
    mocks.pdfjs = fakePdfjs([
      accountPage([
        pdfRow('Jan 3, 2026', 'Lidl', {
          out: '€12.34',
          balance: '€456.78',
          sub: ['Card: ******1234'],
        }),
      ]),
    ])
    const text = csv(pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    const pdf = new File([new TextEncoder().encode('%PDF-1.7\nmade-up bytes')], 'statement.pdf', {
      type: 'application/pdf',
    })
    const names = await store.receiveShared([fileOf('statement.csv', text), pdf])
    expect(names).toEqual({ added: ['statement.csv', 'statement.pdf'], already: [] })
    expect(store.received).toEqual(names)
    expect(store.files.map((f) => [f.name, f.format, f.lines])).toEqual([
      ['statement.csv', 'revolut-csv', 1],
      ['statement.pdf', 'revolut-pdf', 1],
    ])
    expect(store.deviceFiles).toHaveLength(2)
    // No plan or design text says what a file is linked to: no link is written.
    expect(store.files.map((f) => f.linked_to)).toEqual([null, null])
    const saved = await store.downloadFile(store.files[1]!.id)
    expect([saved.name, saved.type]).toEqual(['statement.pdf', 'application/pdf'])
    expect(new Uint8Array(await saved.arrayBuffer())).toEqual(
      new Uint8Array(await pdf.arrayBuffer()),
    )

    expect(await store.receiveShared([fileOf('again.csv', text)])).toEqual({
      added: [],
      already: ['again.csv'],
    })
    expect(store.received).toEqual({ added: [], already: ['again.csv'] })
    await store.addFiles([fileOf('other.csv', csv(pay('Lidl', '2026-02-02 18:41:07', '-7.00')))])
    expect(store.received).toBeNull()
  })

  it("keeps a file's read error for the screen only", async () => {
    const warn = vi.spyOn(console, 'warn')
    const error = vi.spyOn(console, 'error')
    await drop('bad.csv', '"Card Payment,SECRET-LOOKING')
    expect(store.files[0]).toMatchObject({ note: 'Not readable', lines: 0 })
    expect(store.files[0]!.error).toMatch(/Revolut CSV/)
    expect([...warn.mock.calls, ...error.mock.calls].flat().join(' ')).not.toMatch(/SECRET-LOOKING/)
    expect(store.error).toBeNull()
    // After a reload only the note is left.
    expect((await reloaded()).files[0]).toMatchObject({ note: 'Not readable', error: null })
  })

  it('stages the rows of a CSV it understands and keeps the note naming the row it could not read', async () => {
    const file = await drop(
      'part.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00', { State: 'WEIRD' }),
      pay('Lidl', '2026-01-04 10:00:00', '-1.00'),
    )
    const note = '1 row not read: row 3 (unknown state "WEIRD")'
    expect(file).toMatchObject({ format: 'revolut-csv', lines: 2, note, error: null })
    expect(store.staged.map((l) => l.ref)).toEqual([refOf(file, 0), refOf(file, 2)])
    expect((await reloaded()).files[0]).toMatchObject({ lines: 2, note })
  })
})

describe('useImportStore: Undo of the last Import', () => {
  it('PILE-08.9 Undo of an Import whose reverted line deleted a spread pending purchase brings the purchase back with its spread', async () => {
    await textRule('IKEA', HOUSEHOLD)
    await store.load()
    const unsettled = { 'Completed Date': '', Balance: '' }
    await dropAnswered(
      'pending.csv',
      pay('IKEA', '2026-11-10 10:00:00', '-500.00', { State: 'PENDING', ...unsettled }),
    )
    expect((await store.importSelected()).created).toBe(1)
    store.dismissResult()
    const [purchase] = await allTransactions()
    await w.db.run(
      'INSERT INTO budgets (id, name, created_at_utc, updated_at_utc) VALUES (?, ?, ?, ?)',
      ['bgt000000001', 'Home', SEEDED, SEEDED],
    )
    const moves = new SqliteBudgetMovesRepository(w.db, () => new Date())
    const spread = await moves.create(
      ['2026-12-10', '2027-01-10'].map((from_date) => ({
        made_on: '2026-11-10',
        from_budget_id: 'bgt000000001' as ShortId,
        from_date,
        to_budget_id: 'bgt000000001' as ShortId,
        to_date: '2026-11-10',
        amount: moneyAmount(15000, 2, 'EUR'),
        note: 'Spread: IKEA',
        spread_of: purchase!.id,
      })),
    )

    const later = await dropAnswered(
      'reverted.csv',
      pay('IKEA', '2026-11-10 10:00:00', '-500.00', { State: 'REVERTED', ...unsettled }),
    )
    await store.setTicked([refOf(later, 0)], true)
    const imported = await store.importSelected()
    expect(await allTransactions()).toEqual([])
    expect(await moves.list()).toEqual([])

    await store.undoLast(imported.stamp!)

    expect((await allTransactions()).map((t) => t.id)).toEqual([purchase!.id])
    expect((await moves.list()).map((m) => m.id).sort()).toEqual(spread.map((m) => m.id).sort())
  })

  it('undo clears the result', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    expect(store.canUndo).toBe(false)
    const imported = await store.importSelected()
    expect(store.phase).toBe('result')
    expect(store.undoStamp).toBe(imported.stamp)
    expect(store.canUndo).toBe(true)
    expect(store.undoBlocked).toBeNull()

    await store.undoLast(imported.stamp)

    expect(store.result).toBeNull()
    expect(store.phase).toBe('review')
    expect(await allTransactions()).toEqual([])
    expect(await allLines()).toEqual([])
    expect(store.staged.map((l) => l.ref)).toEqual([refOf(file, 0), refOf(file, 1)])
    expect(store.importedSoFar).toEqual([])
    expect(store.deviceFiles.map((f) => [f.imported_at, f.waiting])).toEqual([[null, 2]])
    expect(store.error).toBeNull()
    // Nothing is left to undo.
    expect([store.undoStamp, store.canUndo, store.undoBlocked]).toEqual([null, false, null])
    await expect(store.undoLast(imported.stamp)).rejects.toThrow('There is no import to undo.')
  })

  it('Undo goes once Pavel edits a row the Import created, and says why', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    await store.importSelected()
    expect(store.canUndo).toBe(true)
    const [created] = await allTransactions()

    await useTransactionsStore().update(created!.id, { description__user: 'mine' })

    await vi.waitFor(() => expect(store.canUndo).toBe(false))
    expect(store.undoBlocked).toBe(
      'Undo takes back exactly what this import did, while nothing has changed those rows since; it goes once you edit one of them or a sync brings changes.',
    )
  })

  it('an Undo refused for a change it was not told of changes nothing and says why', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    const result = await store.importSelected()
    const [created] = await allTransactions()
    // A sync brings another device's edit of the row, past the store.
    await w.db.run('UPDATE transactions SET updated_at_utc = ? WHERE id = ?', [
      '2030-01-01T00:00:00.000Z',
      created!.id,
    ])
    expect(store.canUndo).toBe(true)

    await expect(store.undoLast(result.stamp)).rejects.toThrow(
      'nothing has changed those rows since',
    )

    expect(store.error).toBe(
      'Nothing was undone: Undo takes back exactly what this import did, while nothing has changed those rows since; it goes once you edit one of them or a sync brings changes.',
    )
    expect(store.result).toEqual(result)
    expect(await allTransactions()).toHaveLength(1)
    expect(store.staged).toEqual([])
    expect(store.canUndo).toBe(false)
  })

  it('Undo after Save now puts the line back into the review with its kept edit', async () => {
    const file = await dropAnswered(
      'jan.csv',
      pay('nahkauf', '2026-01-02 12:00:00', '-11.99'),
      pay('Lidl', '2026-01-03 12:00:00', '-3.00'),
    )
    const ref = refOf(file, 0)
    const edit = editOf(lineOf(ref), HOUSEHOLD)
    await store.saveNow(ref, edit, { always: false })
    expect(await allTransactions()).toHaveLength(1)
    expect(store.canUndo).toBe(true)

    await store.undoLast(store.undoStamp!)

    expect(await allTransactions()).toEqual([])
    expect(store.staged.map((l) => l.ref)).toEqual([refOf(file, 0), refOf(file, 1)])
    expect(store.staged[0]!.choice).toEqual({ edit, edit_refs: [ref], ticked: true })
    expect(lineOf(ref).group).not.toBe('seen')
  })

  it('an Undo whose staging step fails still takes the import back, and says how to stage its lines', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    await store.importSelected()
    vi.spyOn(w.staging, 'transaction').mockRejectedValueOnce(new Error('quota exceeded'))

    await store.undoLast(store.undoStamp!)

    expect(await allTransactions()).toEqual([])
    expect(store.result).toBeNull()
    expect(store.staged).toEqual([])
    expect(store.error).toBe(
      'The import is undone, but its lines could not be put back into the review (quota exceeded): drop its files again to review them.',
    )
  })

  it('the last Import can still be undone after a reload', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    await store.importSelected()
    store.$dispose()

    store = await reloaded()
    expect(store.canUndo).toBe(true)
    await store.undoLast(store.undoStamp!)
    expect(store.staged.map((l) => l.ref)).toEqual([refOf(file, 0)])
    expect(await allTransactions()).toEqual([])
  })
})

describe('useImportStore: Undo of a record this database does not hold', () => {
  it('is not offered, and pressed anyway undoes nothing and says why', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    await store.importSelected()
    expect(store.canUndo).toBe(true)
    // The app's database was replaced since (its IndexedDB deleted after a migration edit, say):
    // the record names a row it never held.
    const stranger = asUuid('0194ffff-0000-7000-8000-000000000003')
    const last = (await w.staging.lastCommit())!
    await w.staging.transaction((tx) =>
      w.staging.setLastCommitIn(tx, { ...last, created: [...last.created, stranger] }),
    )
    const before = await allTransactions()
    await store.load()

    expect(store.canUndo).toBe(false)
    expect(store.undoBlocked).toBe(
      'Undo takes back exactly what this import did, while nothing has changed those rows since; it goes once you edit one of them or a sync brings changes.',
    )
    await expect(store.undoLast(store.undoStamp!)).rejects.toThrow(
      `Transaction ${stranger} not found`,
    )
    expect(store.error).toBe(`Nothing was undone: Transaction ${stranger} not found`)
    expect(await allTransactions()).toEqual(before)
    expect(store.staged).toEqual([])
    expect(store.canUndo).toBe(false)
  })
})

describe('useImportStore: Undo, fix round 1', () => {
  it("a Save now made from the summary replaces its Import: the summary's Undo is refused and writes nothing", async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
      pay('nahkauf', '2026-01-04 12:00:00', '-11.99'),
    )
    const waiting = refOf(file, 2)
    expect(lineOf(waiting)).toMatchObject({ group: 'waits', missing: ['category'] })
    const imported = await store.importSelected()
    expect(imported.created).toBe(2)
    // From the summary Pavel opens the waiting line and presses Save now.
    await store.saveNow(waiting, editOf(lineOf(waiting), HOUSEHOLD), {
      always: false,
    })
    expect(store.result).toEqual(imported)
    expect(store.undoStamp).not.toBe(imported.stamp)
    const before = await allTransactions()
    expect(before).toHaveLength(3)

    await expect(store.undoLast(imported.stamp)).rejects.toThrow(UNDO_SUPERSEDED)

    expect(store.error).toBe(`Nothing was undone: ${UNDO_SUPERSEDED}`)
    expect(await allTransactions()).toEqual(before)
    expect(store.staged).toEqual([])
    expect(store.result).toEqual(imported)
    // The Save now itself can still be undone.
    expect(store.canUndo).toBe(true)
  })

  it('an Import whose later batch fails in staging is never offered for Undo', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const start = new Date('2026-01-01T08:00:00.000Z').getTime()
    const wall = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19)
    await dropAnswered(
      'big.csv',
      ...Array.from({ length: 302 }, (_, i) =>
        pay('Lidl', wall(start + i * 7 * 60_000), `-${i + 1}.00`),
      ),
    )
    // The first batch's staging step goes through; the second batch's fails.
    const real = w.staging.transaction.bind(w.staging) as typeof w.staging.transaction
    vi.spyOn(w.staging, 'transaction')
      .mockImplementationOnce(real)
      .mockRejectedValueOnce(new Error('quota exceeded'))
    await expect(store.importSelected()).rejects.toThrow('quota exceeded')
    expect(await allTransactions()).toHaveLength(302)

    expect(store.canUndo).toBe(false)
    expect(store.undoBlocked).toBe(UNDO_INCOMPLETE)
    await expect(store.undoLast(store.undoStamp!)).rejects.toThrow(UNDO_INCOMPLETE)
    expect(await allTransactions()).toHaveLength(302)
  })

  it('Undo gives the accounts their balances back', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    const accounts = useAccountsStore()
    const balance = () => accounts.accounts.find((a) => a.id === REVOLUT)!.balance
    expect(balance()).toMatchObject({ value: 0 })
    const imported = await store.importSelected()
    expect(balance()).toMatchObject({ value: -1234, scale: 2 })

    await store.undoLast(imported.stamp)

    expect(balance()).toMatchObject({ value: 0 })
  })

  // Fix round 1 of task R2 changed these two: the lines Undo does not put back keep their marks.
  it('Undo keeps the lines the Import refused named and unticked: they were never written', async () => {
    await textRule('Lidl', GROCERIES)
    const mine = await myRow(-1250, '2026-01-05 15:30:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    const ref = refOf(file, 0)
    await store.decide(ref, { kind: 'pick', transaction_id: mine.id })
    const real = w.transactions.writePlannedBatch.bind(w.transactions)
    vi.spyOn(w.transactions, 'writePlannedBatch').mockImplementationOnce(async (...args) => {
      await w.transactions.softDelete(mine.id)
      return real(...args)
    })
    const imported = await store.importSelected()
    expect(store.refused).toEqual([ref])

    await store.undoLast(imported.stamp)

    expect(store.refused).toEqual([ref])
    expect(store.lineMark(ref)).toBe('refused')
    expect(lineOf(ref).ticked).toBe(false)
    // The line Undo put back is not named.
    expect(store.lineMark(refOf(file, 1))).toBeNull()
    expect(lineOf(refOf(file, 1)).ticked).toBe(true)
  })

  it('Undo keeps the lines named as changed since Pavel looked named and unticked', async () => {
    await textRule('Lidl', GROCERIES)
    const mine = await myRow(-1250, '2026-01-05 15:30:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    const picked = refOf(file, 0)
    await store.decide(picked, { kind: 'pick', transaction_id: mine.id })
    await w.transactions.softDelete(mine.id)
    const imported = await store.importSelected()
    expect(store.changedSince).toEqual([picked])

    await store.undoLast(imported.stamp)

    expect(store.changedSince).toEqual([picked])
    expect(lineOf(picked)).toMatchObject({ group: 'new', ticked: false })
    expect(store.lineMark(refOf(file, 1))).toBeNull()
  })

  it('Undo clears the lines a later Import refused for taking one row twice', async () => {
    await textRule('Lidl', GROCERIES)
    const mine = await myRow(-1500, '2026-01-02 08:00:00')
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 10:00:00', '-10.00'),
      pay('Lidl', '2026-01-02 11:00:00', '-20.00'),
      pay('Lidl', '2026-01-02 12:00:00', '-30.00'),
    )
    const [a, b, c] = [refOf(file, 0), refOf(file, 1), refOf(file, 2)]
    await store.setTicked([b, c], false)
    const imported = await store.importSelected()
    store.dismissResult()
    vi.mocked(planCommit).mockImplementationOnce(() => {
      throw new RowTakenTwiceError(mine.id, [b, c])
    })
    await store.setTicked([b, c], true)
    await expect(store.importSelected()).rejects.toThrow(RowTakenTwiceError)
    expect(store.takenTwice).toEqual({ transaction_id: mine.id, refs: [b, c] })
    // The refused Import wrote nothing: the first one is still the last.
    expect(store.undoStamp).toBe(imported.stamp)

    await store.undoLast(imported.stamp)

    expect(store.takenTwice).toBeNull()
    expect(store.staged.map((l) => l.ref)).toEqual([a, b, c])
  })

  it("canUndo and undoBlocked read the record's summary, never its staged lines", async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropAnswered('jan.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    const whole = vi.spyOn(w.staging, 'lastCommit')
    await store.importSelected()
    await store.load()
    expect(store.canUndo).toBe(true)
    expect(whole).not.toHaveBeenCalled()
    expect(UNDO_BLOCKED).toMatch(/nothing has changed those rows since/)
  })
})

describe('useImportStore: Undo, fix round 2', () => {
  it('a Save now refused at its batch keeps the Import before undoable', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('nahkauf', '2026-01-04 12:00:00', '-11.99'),
    )
    const waiting = refOf(file, 1)
    const imported = await store.importSelected()
    vi.spyOn(w.transactions, 'writePlannedBatch').mockRejectedValueOnce(new Error('disk full'))

    await expect(
      store.saveNow(waiting, editOf(lineOf(waiting), HOUSEHOLD), {
        always: false,
      }),
    ).rejects.toThrow('disk full')

    expect(store.undoStamp).toBe(imported.stamp)
    expect(store.canUndo).toBe(true)
    await store.undoLast(imported.stamp)
    expect(await allTransactions()).toEqual([])
  })

  it('Save now gives the stamp its Undo takes', async () => {
    const file = await dropAnswered('jan.csv', pay('nahkauf', '2026-01-02 12:00:00', '-11.99'))
    const ref = refOf(file, 0)

    const stamp = await store.saveNow(ref, editOf(lineOf(ref), HOUSEHOLD), {
      always: false,
    })

    expect(stamp).not.toBeNull()
    expect(store.undoStamp).toBe(stamp)
    await store.undoLast(stamp!)
    expect(await allTransactions()).toEqual([])
  })
})

describe('useImportStore: Combine and Split up drop the kept edits they regroup (R4, P-1)', () => {
  const NO_ALSO = { always: false }
  /** The amounts of the live transactions, in cents, smallest first. */
  const amounts = async () =>
    (await allTransactions()).map((t) => t.amount__from.value).sort((a, b) => a - b)
  const choiceOf = (ref: string) => store.staged.find((l) => l.ref === ref)?.choice ?? null

  /** Two Lidl lines of one account (−12.34 and −5.00, together −17.34), complete by a text rule. */
  async function twoLidls() {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    return [refOf(file, 0), refOf(file, 1)] as const
  }

  it('Keep for import on a line, then Combine: the group goes in as the sum of its lines', async () => {
    const [first, second] = await twoLidls()
    await store.keep(first, editOf(lineOf(first), HOUSEHOLD), NO_ALSO)
    expect(choiceOf(first)?.edit).toBeDefined()

    await store.combine([first, second])
    // The edit was made for the line alone: the group is proposed afresh, as one of their sum.
    expect(choiceOf(first)?.edit).toBeUndefined()
    expect(lineOf(first)).toMatchObject({
      refs: [first, second],
      ticked: true,
      proposal: { action: 'create', input: { amount__from: moneyAmount(1734, 2, 'EUR') } },
    })

    await store.importSelected()
    expect(await amounts()).toEqual([1734])
  })

  it('Combine, Keep for import on the group, then Split up: each line goes in with its own amount', async () => {
    const [first, second] = await twoLidls()
    await store.combine([first, second])
    const edit = editOf(lineOf(first), HOUSEHOLD)
    expect(edit.input.amount__from).toEqual(moneyAmount(1734, 2, 'EUR'))
    await store.keep(first, edit, NO_ALSO)
    expect(choiceOf(first)?.edit).toEqual(edit)

    await store.uncombine(first)
    // The edit was made for the group: each line is proposed afresh, on its own.
    expect([choiceOf(first)?.edit, choiceOf(second)?.edit]).toEqual([undefined, undefined])
    expect(lineOf(first).proposal).toMatchObject({
      action: 'create',
      input: { amount__from: moneyAmount(1234, 2, 'EUR') },
    })

    await store.importSelected()
    expect(await amounts()).toEqual([500, 1234])
  })

  it('a line Split up from a group whose edit was kept shows its own tick again, not the one the keep set', async () => {
    // No rule knows nahkauf: alone, each line is incomplete and waits, unticked.
    const file = await dropAnswered(
      'jan.csv',
      pay('nahkauf', '2026-01-02 12:00:00', '-11.99'),
      pay('nahkauf', '2026-01-03 12:00:00', '-4.01'),
    )
    const [first, second] = [refOf(file, 0), refOf(file, 1)]
    expect(lineOf(first)).toMatchObject({ group: 'waits', ticked: false })
    await store.combine([first, second])
    await store.keep(first, editOf(lineOf(first), HOUSEHOLD), NO_ALSO)
    expect(choiceOf(first)).toMatchObject({ ticked: true, combine: first })

    await store.uncombine(first)
    expect(choiceOf(first)).toBeNull()
    expect(lineOf(first)).toMatchObject({ group: 'waits', ticked: false })
    expect(lineOf(second)).toMatchObject({ group: 'waits', ticked: false })
    // Neither goes into "To sort" by a tick Pavel gave the group's edit.
    await store.importSelected()
    expect(await amounts()).toEqual([])
  })

  it("with no kept edit, Combine and Split up keep the lines' ticks and other choices as before", async () => {
    const [first, second] = await twoLidls()
    await store.setTicked([second], false)
    await store.combine([first, second])
    expect([choiceOf(first), choiceOf(second)]).toEqual([
      { combine: first },
      { combine: first, ticked: false },
    ])
    await store.uncombine(first)
    expect([choiceOf(first), choiceOf(second)]).toEqual([null, { ticked: false }])

    await store.combine([first, second])
    await store.importSelected()
    expect(await amounts()).toEqual([1734])
  })
})

describe('useImportStore: a kept edit applies only to the lines it was made for (R5)', () => {
  const NO_ALSO = { always: false }
  const EUR = (cents: number) => moneyAmount(cents, 2, 'EUR')
  /** The amounts of the live transactions, in cents, smallest first. */
  const amounts = async () =>
    (await allTransactions()).map((t) => t.amount__from.value).sort((a, b) => a - b)
  /** The live transactions' main categories, by amount in cents. */
  const categoriesByAmount = async () =>
    new Map(
      (await allTransactions()).map((t) => [t.amount__from.value, t.categories[0]?.category_id]),
    )
  const choiceOf = (ref: string) => store.staged.find((l) => l.ref === ref)?.choice ?? null
  /** The review line whose own ref is `ref` (not a line holding it). */
  const ownLine = (ref: string) => store.review!.lines.find((l) => l.ref === ref)

  /** Two Lidl lines of one file (−12.34 and −5.00), complete by a text rule (Groceries). */
  async function twoLidls() {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered(
      'jan.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    return [refOf(file, 0), refOf(file, 1)] as const
  }

  /** Combines `refs` and keeps an edit on the group: the group's own proposal, in Household. */
  async function combineAndKeep(refs: readonly string[]) {
    await store.combine(refs)
    const edit = editOf(lineOf(refs[0]!), HOUSEHOLD)
    await store.keep(refs[0]!, edit, NO_ALSO)
    return edit
  }

  it('Combine, Keep for import on the group, Ignore selected: each line under Seen before proposes and imports its own amount', async () => {
    const [first, second] = await twoLidls()
    const edit = await combineAndKeep([first, second])
    expect(edit.input.amount__from).toEqual(EUR(1734))

    await store.ignoreSelected()
    // The lines show apart: neither takes the group's edit, which stays stored for the group.
    expect(ownLine(first)).toMatchObject({
      group: 'seen',
      refs: [first],
      proposal: {
        action: 'create',
        input: { amount__from: EUR(1234), categories: [{ category_id: GROCERIES }] },
      },
    })
    expect(ownLine(second)).toMatchObject({
      group: 'seen',
      refs: [second],
      proposal: { action: 'create', input: { amount__from: EUR(500) } },
    })
    expect(choiceOf(first)?.edit_refs).toEqual([first, second])

    await store.setTicked([first], true)
    await store.importSelected()
    expect(await amounts()).toEqual([1234])
    expect((await categoriesByAmount()).get(1234)).toBe(GROCERIES)
  })

  it('Combine lines of two files, Keep for import on the group, Remove the second file: the first line alone goes in with its own amount', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const a = await dropAnswered('a.csv', pay('Lidl', '2026-01-02 18:41:07', '-12.34'))
    const b = await dropAnswered('b.csv', pay('Lidl', '2026-01-03 10:00:00', '-5.00'))
    const [first, second] = [refOf(a, 0), refOf(b, 0)]
    const edit = await combineAndKeep([first, second])
    expect(edit.input.amount__from).toEqual(EUR(1734))

    await store.removeFile(b.id)
    expect(lineOf(first)).toMatchObject({
      refs: [first],
      group: 'new',
      ticked: true,
      proposal: {
        action: 'create',
        input: { amount__from: EUR(1234), categories: [{ category_id: GROCERIES }] },
      },
    })
    await store.importSelected()
    expect(await amounts()).toEqual([1234])
    expect((await categoriesByAmount()).get(1234)).toBe(GROCERIES)
  })

  it('a group of three that loses a line to Remove file proposes the sum of the two left, without the edit', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const a = await dropAnswered(
      'a.csv',
      pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
      pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    )
    const b = await dropAnswered('b.csv', pay('Lidl', '2026-01-04 09:00:00', '-2.66'))
    const [first, second, third] = [refOf(a, 0), refOf(a, 1), refOf(b, 0)]
    const edit = await combineAndKeep([first, second, third])
    expect(edit.input.amount__from).toEqual(EUR(2000))

    await store.removeFile(b.id)
    // Still a group (two lines combined by Pavel), proposed afresh as one of their sum.
    expect(lineOf(first)).toMatchObject({
      refs: [first, second],
      group: 'new',
      ticked: true,
      proposal: {
        action: 'create',
        input: { amount__from: EUR(1734), categories: [{ category_id: GROCERIES }] },
      },
    })
    await store.importSelected()
    expect(await amounts()).toEqual([1734])
    expect((await categoriesByAmount()).get(1734)).toBe(GROCERIES)
  })

  it('a line left alone by Remove file waits unticked again, not ticked by the keep of its group', async () => {
    // No rule knows nahkauf: alone, each line is incomplete and waits, unticked.
    const a = await dropAnswered('a.csv', pay('nahkauf', '2026-01-02 12:00:00', '-11.99'))
    const b = await dropAnswered('b.csv', pay('nahkauf', '2026-01-03 12:00:00', '-4.01'))
    const [first, second] = [refOf(a, 0), refOf(b, 0)]
    expect(lineOf(first)).toMatchObject({ group: 'waits', ticked: false })
    await combineAndKeep([first, second])
    expect(choiceOf(first)).toMatchObject({ ticked: true, combine: first })

    await store.removeFile(b.id)
    expect(choiceOf(first)?.edit).toBeUndefined()
    expect(choiceOf(first)?.ticked).toBeUndefined()
    expect(lineOf(first)).toMatchObject({
      refs: [first],
      group: 'waits',
      ticked: false,
      proposal: { action: 'create', input: { amount__from: EUR(1199) } },
    })
    // It does not go into "To sort" by a tick Pavel gave the group's edit.
    await store.importSelected()
    expect(await amounts()).toEqual([])
  })

  it('an unchanged group keeps its edit: after a reload, and after Undo of its Import', async () => {
    const [first, second] = await twoLidls()
    await combineAndKeep([first, second])
    expect(choiceOf(first)?.edit_refs).toEqual([first, second])
    const kept = {
      refs: [first, second],
      proposal: {
        action: 'create',
        input: { amount__from: EUR(1734), categories: [{ category_id: HOUSEHOLD }] },
      },
    }
    expect(lineOf(first)).toMatchObject(kept)

    store.$dispose()
    store = await reloaded()
    expect(lineOf(first)).toMatchObject(kept)

    const imported = await store.importSelected()
    expect(await amounts()).toEqual([1734])
    expect((await categoriesByAmount()).get(1734)).toBe(HOUSEHOLD)
    await store.undoLast(imported.stamp!)
    expect(await amounts()).toEqual([])
    expect(choiceOf(first)?.edit_refs).toEqual([first, second])
    expect(lineOf(first)).toMatchObject(kept)

    await store.importSelected()
    expect(await amounts()).toEqual([1734])
    expect((await categoriesByAmount()).get(1734)).toBe(HOUSEHOLD)
  })

  it('an ignored group gets its edit back with Undo of the Ignore', async () => {
    const [first, second] = await twoLidls()
    await combineAndKeep([first, second])
    const stamp = await store.ignoreSelected()
    expect(ownLine(first)).toMatchObject({ refs: [first], group: 'seen' })

    await store.undoLast(stamp!)
    expect(choiceOf(first)?.edit_refs).toEqual([first, second])
    expect(lineOf(first)).toMatchObject({
      refs: [first, second],
      proposal: {
        action: 'create',
        input: { amount__from: EUR(1734), categories: [{ category_id: HOUSEHOLD }] },
      },
    })
    await store.setTicked([first], true)
    await store.importSelected()
    expect(await amounts()).toEqual([1734])
    expect((await categoriesByAmount()).get(1734)).toBe(HOUSEHOLD)
  })

  it('Undo of a group’s Import after one of its files was removed gives the line left back unticked, without the edit', async () => {
    // No rule knows nahkauf: alone, each line is incomplete and waits, unticked.
    const a = await dropAnswered('a.csv', pay('nahkauf', '2026-01-02 12:00:00', '-11.99'))
    const b = await dropAnswered('b.csv', pay('nahkauf', '2026-01-03 12:00:00', '-4.01'))
    const [first, second] = [refOf(a, 0), refOf(b, 0)]
    await combineAndKeep([first, second])
    const imported = await store.importSelected()
    expect(await amounts()).toEqual([1600])
    await store.removeFile(b.id)

    await store.undoLast(imported.stamp!)
    expect(await amounts()).toEqual([])
    // Only the first line comes back (the second's file is gone): its group's edit and the tick
    // keeping it gave do not.
    expect(store.staged.map((l) => l.ref)).toEqual([first])
    expect(choiceOf(first)).toEqual({ combine: first })
    expect(lineOf(first)).toMatchObject({
      refs: [first],
      group: 'waits',
      ticked: false,
      proposal: { action: 'create', input: { amount__from: EUR(1199) } },
    })
    // It does not go into "To sort" by a tick Pavel gave the group's edit.
    await store.importSelected()
    expect(await amounts()).toEqual([])
  })

  it('Keep for import on a pair stamps both its lines, and the pair goes in with the edit, also after a reload', async () => {
    const at = '2026-01-05 09:00:00'
    const move = (product: string, amount: string) =>
      row({
        Type: 'Transfer',
        Product: product,
        Description: 'To EUR Rainy day',
        'Started Date': at,
        'Completed Date': at,
        Amount: amount,
      })
    const file = await drop('jan.csv', move('Current', '-100.00'), move('Deposit', '100.00'))
    await store.answerPart(file.id, CURRENT, { account_id: REVOLUT })
    await store.answerPart(file.id, 'revolut-csv|Deposit|EUR|Rainy day', { account_id: RAINY })
    const [out, into] = [refOf(file, 0), refOf(file, 1)]
    expect(lineOf(out)).toMatchObject({ refs: [out, into], group: 'pair' })

    const edit = editOf(lineOf(out), OWN_MOVES, { description__user: 'for the rainy day' })
    await store.keep(out, edit, NO_ALSO)
    expect(choiceOf(out)?.edit_refs).toEqual([out, into])
    const kept = {
      refs: [out, into],
      proposal: { action: 'create', input: { description__user: 'for the rainy day' } },
    }
    expect(lineOf(out)).toMatchObject(kept)

    store.$dispose()
    store = await reloaded()
    expect(lineOf(out)).toMatchObject(kept)
    await store.importSelected()
    const written = await allTransactions()
    expect(written.map((t) => [t.account_id__from, t.account_id__to, t.description__user])).toEqual(
      [[REVOLUT, RAINY, 'for the rainy day']],
    )
  })

  it('Keep for import stamps the line the edit was made for, and writes nothing on the other line', async () => {
    const [first, second] = await twoLidls()
    await store.keep(first, editOf(lineOf(first), HOUSEHOLD), { always: false })
    expect(choiceOf(first)?.edit_refs).toEqual([first])
    // The other Lidl line keeps no edit, and its rule's guess (MATCH-14.12).
    expect(choiceOf(second)).toBeNull()
    expect(lineOf(second).proposal).toMatchObject({
      input: { amount__from: EUR(500), categories: [{ category_id: GROCERIES }] },
    })
  })
})

describe('useImportStore: the zone a file is read in follows the home zone (TZ-11.1, TZ-11.2)', () => {
  const TBILISI = 'Asia/Tbilisi'
  const THREE = [
    pay('Lidl', '2026-01-02 18:41:07', '-12.34'),
    pay('Lidl', '2026-01-03 10:00:00', '-5.00'),
    pay('Lidl', '2026-01-04 09:00:00', '-2.66'),
  ]

  const setHome = (zone: string) => new SyncedSettingsRepository(w.db).set(HOME_ZONE, zone)
  /** No home zone set: the state of a device that never picked one or synced. */
  const unsetHome = () => w.db.run('DELETE FROM synced_settings')
  const zoneOfFile = (name: string) => {
    const f = store.files.find((x) => x.name === name)!
    return { zone: f.zone, source: f.zone_source }
  }
  async function inDeviceZone(zone: string, body: () => Promise<void>): Promise<void> {
    const before = process.env.TZ
    process.env.TZ = zone
    try {
      await body()
    } finally {
      if (before === undefined) delete process.env.TZ
      else process.env.TZ = before
    }
  }

  it('TZ-11.1 reads a CSV nothing was recorded for in the home zone', async () => {
    await setHome(TBILISI)
    await drop('a.csv', ...THREE)
    expect(zoneOfFile('a.csv')).toEqual({ zone: TBILISI, source: 'default' })
  })

  it.each(['Europe/Berlin', 'America/New_York'])(
    'TZ-11.1 with no home zone, reads a CSV in the device zone (%s)',
    async (device) => {
      await unsetHome()
      await inDeviceZone(device, async () => {
        await drop('a.csv', ...THREE)
        expect(zoneOfFile('a.csv')).toEqual({ zone: device, source: 'default' })
      })
    },
  )

  it('TZ-11.1 lines recorded under another zone still win over the home zone', async () => {
    await setHome('Europe/Berlin')
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropAnswered('first.csv', ...THREE)
    expect((await store.importSelected()).created).toBe(3)
    await setHome(TBILISI)
    await drop('second.csv', ...THREE, pay('Lidl', '2026-01-05 09:00:00', '-1.00'))
    expect(zoneOfFile('second.csv')).toEqual({ zone: 'Europe/Berlin', source: 'overlap' })
  })

  /** Two payments, and a later one only the next export holds. */
  const TWO = [
    pay('Lidl', '2026-01-10 08:15:20', '-4.20'),
    pay('Lidl', '2026-01-11 19:02:11', '-3.10'),
  ]
  const LATER = pay('Lidl', '2026-01-25 12:00:00', '-1.00')
  /** The amounts of the live rows of Revolut EUR in `world`. */
  const amountsIn = async (world: World = w) =>
    (await world.transactions.listForImport([REVOLUT], '2000-01-01'))
      .map((t) => t.amount__from.value)
      .sort((x, y) => x - y)

  it('TZ-11.1 TZ-16.3 after a home-zone change, an export sharing two lines with an earlier import reads them as seen: one row per payment', async () => {
    await setHome(TBILISI)
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropAnswered('first.csv', ...TWO)
    expect((await store.importSelected()).created).toBe(2)
    store.dismissResult()
    await setHome('America/New_York')

    const later = await dropAnswered('later.csv', ...TWO, LATER)

    expect(zoneOfFile('later.csv')).toEqual({ zone: TBILISI, source: 'overlap' })
    expect([0, 1, 2].map((i) => lineOf(refOf(later, i)).group)).toEqual(['seen', 'seen', 'new'])
    expect((await store.importSelected()).created).toBe(1)
    // One row for each of the two payments, and one for the later payment.
    expect(await amountsIn()).toEqual([100, 310, 420])
  })

  it('TZ-11.1 TZ-16.3 after a home-zone change, a file sharing no line with earlier imports of its period is read in the new home zone', async () => {
    await setHome(TBILISI)
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropAnswered('first.csv', ...TWO)
    expect((await store.importSelected()).created).toBe(2)
    store.dismissResult()
    await setHome('America/New_York')

    // Other payments of the same days: the rows in Tbilisi make it a candidate, but no line fits it.
    await drop('other.csv', pay('Lidl', '2026-01-10 12:00:00', '-7.70'), LATER)

    expect(zoneOfFile('other.csv')).toEqual({ zone: 'America/New_York', source: 'default' })
  })

  it.each(['memory', 'github'] as const)(
    'TZ-11.1 TZ-16.3 an import on one device, the home zone changed, then an export sharing two lines on the other: one row per payment (%s)',
    async (kind) => {
      const remote = new FakeGitHubRemote()
      const memory = new FakeSyncBackend()
      const syncOf = (world: World, name: string) => {
        const backend: SyncBackend =
          kind === 'memory'
            ? memory
            : new GitHubCsvBackend(
                remote.transport({ repo: 'me/mt', branch: 'main', token: 't', path: '' }),
              )
        let lastKnown: RemoteState | null = null
        return () =>
          runSync(world.db, {
            backend,
            deviceName: name,
            now: () => new Date(),
            migrate: async () => {},
            loadLastKnown: () => lastKnown,
            saveLastKnown: (state) => {
              lastKnown = state
            },
            sleep: async () => {},
          })
      }
      const other = await newWorld()
      try {
        const syncA = syncOf(w, 'A')
        const syncB = syncOf(other, 'B')
        // A imports the two payments while the home zone is Tbilisi, then it becomes New York.
        await setHome(TBILISI)
        await textRule('Lidl', GROCERIES)
        await store.load()
        await dropAnswered('first.csv', ...TWO)
        expect((await store.importSelected()).created).toBe(2)
        store.dismissResult()
        await setHome('America/New_York')
        await syncA()
        await syncB()

        // B drops an export that shares the two lines.
        store.$dispose()
        fill(other)
        store = await reloaded()
        const time = useTimeSettingsStore()
        await time.hydrate()
        expect(time.effectiveHomeZone).toBe('America/New_York')
        const later = await dropAnswered('later.csv', ...TWO, LATER)
        expect(zoneOfFile('later.csv')).toEqual({ zone: TBILISI, source: 'overlap' })
        expect([0, 1, 2].map((i) => lineOf(refOf(later, i)).group)).toEqual(['seen', 'seen', 'new'])
        expect((await store.importSelected()).created).toBe(1)
        await syncB()
        await syncA()

        // On both devices, one row for each of the two payments, and one for the later payment.
        expect(await amountsIn(other)).toEqual([100, 310, 420])
        expect(await amountsIn(w)).toEqual([100, 310, 420])
      } finally {
        // B's stores go first, and their background reads settle, before its databases close.
        for (const s of [store, useTransactionsStore(), useAccountsStore(), useTagsStore()]) {
          s.$dispose()
        }
        await new Promise((resolve) => setTimeout(resolve, 10))
        fill(w)
        await closeWorld(other)
      }
    },
  )

  it('TZ-12.2 a new transaction with no journey and no typed row takes the home zone: its wall clock, zone and day', async () => {
    // A zone whose offset differs from the run's, so it cannot match the device's by accident.
    const { zone } = otherZone(new Date('2026-01-14T21:00:00Z'))
    await setHome(zone)
    await textRule('Lidl', GROCERIES)
    await store.load()
    await dropAnswered('jan.csv', pay('Lidl', '2026-01-14 22:00:00', '-12.34'))
    expect((await store.importSelected()).created).toBe(1)
    const [t] = await allTransactions()
    expect(t!.transaction_at.zone).toBe(zone)
    expect(t!.transaction_at.local).toMatch(/^2026-01-14T22:00:00/)
  })

  it('TZ-11.2 reads a PDF in the home zone', async () => {
    await setHome(TBILISI)
    mocks.pdfjs = fakePdfjs([
      accountPage([
        pdfRow('Jan 5, 2026', 'Lidl', {
          out: '€12.34',
          balance: '€456.78',
          sub: ['Card: ******1234'],
        }),
      ]),
    ])
    await store.addFiles([
      new File([new TextEncoder().encode('%PDF-1.7\nhome')], 'home.pdf', {
        type: 'application/pdf',
      }),
    ])
    expect(zoneOfFile('home.pdf')).toEqual({ zone: TBILISI, source: 'default' })
  })

  it('TZ-16.3 a home zone changed later leaves a staged file in its zone; the next file takes the new one', async () => {
    await setHome(TBILISI)
    await drop('old.csv', ...THREE)
    await setHome('Asia/Tokyo')
    await drop('new.csv', pay('Lidl', '2026-02-02 18:41:07', '-1.00'))
    expect(zoneOfFile('old.csv').zone).toBe(TBILISI)
    expect(zoneOfFile('new.csv').zone).toBe('Asia/Tokyo')
    // A reload reads the stored zone, not the home zone.
    store = await reloaded()
    expect(zoneOfFile('old.csv').zone).toBe(TBILISI)
  })

  it('TZ-16.2 a home zone this device cannot use is ignored: the file is read in the device zone', async () => {
    await setHome('Mars/Base')
    await inDeviceZone('America/New_York', async () => {
      await drop('a.csv', ...THREE)
      expect(zoneOfFile('a.csv').zone).toBe('America/New_York')
    })
  })

  it('TZ-11.3 a zone the user picked for the file stays whatever the home zone is', async () => {
    await setHome(TBILISI)
    const file = await drop('a.csv', ...THREE)
    await store.setZone(file.id, 'Asia/Yerevan')
    expect(zoneOfFile('a.csv')).toEqual({ zone: 'Asia/Yerevan', source: 'typed' })
    await setHome('Asia/Tokyo')
    await drop('b.csv', pay('Lidl', '2026-02-02 18:41:07', '-1.00'))
    expect(zoneOfFile('a.csv').zone).toBe('Asia/Yerevan')
  })

  it('TZ-11.1 the home zone another tab or a sync stored is read at the next file', async () => {
    await unsetHome()
    await drop('a.csv', ...THREE)
    const before = zoneOfFile('a.csv').zone
    const other = [TBILISI, 'Asia/Tokyo'].find((z) => z !== before)!
    // Not through this tab's store: the row is written under it, as a sync's merge does.
    await setHome(other)
    await drop('b.csv', pay('Lidl', '2026-02-02 18:41:07', '-1.00'))
    expect(zoneOfFile('b.csv').zone).toBe(other)
  })

  it('TZ-11.1 TZ-16.3 the home zone changed in this tab between two drops: each file takes the zone of its drop', async () => {
    const time = useTimeSettingsStore()
    await time.setHomeZone(TBILISI)
    await drop('first.csv', ...THREE)
    await time.setHomeZone('Asia/Tokyo')
    await drop('second.csv', pay('Lidl', '2026-02-02 18:41:07', '-1.00'))
    await time.setHomeZone(TBILISI)
    await drop('third.csv', pay('Lidl', '2026-02-03 18:41:07', '-1.00'))
    expect(zoneOfFile('first.csv').zone).toBe(TBILISI)
    expect(zoneOfFile('second.csv').zone).toBe('Asia/Tokyo')
    expect(zoneOfFile('third.csv').zone).toBe(TBILISI)
  })

  it('TZ-11.1 TZ-16.3 a second tab that has not reloaded reads the zone the first tab stored, at each drop', async () => {
    // Tab 2 is this store: its time settings read Tbilisi at the first drop.
    await setHome(TBILISI)
    await drop('tab2-first.csv', ...THREE)
    const time = useTimeSettingsStore()
    expect(time.homeZone).toBe(TBILISI)
    // Tab 1 changes the zone, twice; this tab's store is not told.
    await setHome('Asia/Tokyo')
    expect(time.homeZone).toBe(TBILISI)
    await drop('tab2-second.csv', pay('Lidl', '2026-02-02 18:41:07', '-1.00'))
    await setHome('Asia/Yerevan')
    await drop('tab2-third.csv', pay('Lidl', '2026-02-03 18:41:07', '-1.00'))
    expect(zoneOfFile('tab2-first.csv').zone).toBe(TBILISI)
    expect(zoneOfFile('tab2-second.csv').zone).toBe('Asia/Tokyo')
    expect(zoneOfFile('tab2-third.csv').zone).toBe('Asia/Yerevan')
  })

  it('TZ-16.2 a device that cannot tell its zone reads a CSV in UTC and seeds nothing', async () => {
    await unsetHome()
    const spy = vi
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ timeZone: undefined } as unknown as Intl.ResolvedDateTimeFormatOptions)
    try {
      await drop('a.csv', ...THREE)
      expect(zoneOfFile('a.csv')).toEqual({ zone: 'Etc/UTC', source: 'default' })
      expect(await w.db.exec('SELECT * FROM synced_settings')).toEqual([])
    } finally {
      spy.mockRestore()
    }
  })

  it('TZ-11.1 with no home zone, a device zone changed between two drops shows at the second', async () => {
    await unsetHome()
    await inDeviceZone('America/New_York', async () => {
      await drop('a.csv', ...THREE)
      expect(zoneOfFile('a.csv').zone).toBe('America/New_York')
    })
    await inDeviceZone('Asia/Tokyo', async () => {
      await drop('b.csv', pay('Lidl', '2026-02-02 18:41:07', '-1.00'))
      expect(zoneOfFile('b.csv').zone).toBe('Asia/Tokyo')
    })
  })
})

describe('useImportStore: a statement lists a payment once, also after part of its file was imported (MATCH-12.9)', () => {
  /** The fuel hold of one statement (pending at 07:55:12), and the next payment 28 s later. */
  const P = pay('Lidl', '2026-03-03 07:55:12', '-3.80', {
    State: 'PENDING',
    'Completed Date': '',
    Balance: '',
  })
  const C = pay('Lidl', '2026-03-03 07:55:40', '-3.80')
  const NO_ALSO = { always: false }

  /** What `main` answers for the later payment: a transaction of its own, never the hold's completion. */
  const isNew = (ref: string) => {
    const line = lineOf(ref)
    expect(line.group).toBe('new')
    expect(line.proposal).toMatchObject({ action: 'create' })
  }

  it('MATCH-12.9 Import selected with the later line unticked leaves it new, not the hold’s completion', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered('mar.csv', P, C)
    const [held, later] = [refOf(file, 0), refOf(file, 1)]
    isNew(later)
    await store.setTicked([later], false)
    await store.importSelected()
    expect(await allTransactions()).toHaveLength(1)
    expect(store.staged.map((l) => l.ref)).toEqual([later])
    expect(store.staged.map((l) => l.ref)).not.toContain(held)
    isNew(later)
  })

  it('MATCH-12.9 Save now on the hold leaves the later line new', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered('mar.csv', P, C)
    const [held, later] = [refOf(file, 0), refOf(file, 1)]
    await store.saveNow(held, editOf(lineOf(held), HOUSEHOLD), NO_ALSO)
    expect(await allTransactions()).toHaveLength(1)
    expect(store.staged.map((l) => l.ref)).toEqual([later])
    isNew(later)
  })

  /** The same 28 s later payment as a reverted line (it started at 07:55:42). */
  const R = pay('Lidl', '2026-03-03 07:55:42', '-3.80', {
    State: 'REVERTED',
    'Completed Date': '',
    Balance: '',
  })

  it('MATCH-12.9 Save now on the hold leaves a later line new when a kept copy of it sits in an earlier file', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const onlyC = await dropAnswered('only-c.csv', C)
    const file = await dropAnswered('mar.csv', P, C)
    await store.saveNow(refOf(file, 0), editOf(lineOf(refOf(file, 0)), HOUSEHOLD), NO_ALSO)
    expect(await allTransactions()).toHaveLength(1)
    isNew(refOf(onlyC, 0))
  })

  it('MATCH-12.9 Import selected with the later line unticked leaves it new when a kept copy of it sits in an earlier file', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const onlyC = await dropAnswered('only-c.csv', C)
    const file = await dropAnswered('mar.csv', P, C)
    await store.setTicked([refOf(onlyC, 0), refOf(file, 1)], false)
    await store.importSelected()
    expect(await allTransactions()).toHaveLength(1)
    isNew(refOf(onlyC, 0))
  })

  it.each(['same file', 'an earlier file'])(
    'MATCH-12.9 Save now on the hold leaves a reverted line of %s dropped, never proposing to delete the hold',
    async (where) => {
      await textRule('Lidl', GROCERIES)
      await store.load()
      const early = where === 'an earlier file' ? await dropAnswered('only-r.csv', R) : null
      const file = await dropAnswered('mar.csv', P, R)
      await store.saveNow(refOf(file, 0), editOf(lineOf(refOf(file, 0)), HOUSEHOLD), NO_ALSO)
      const ref = refOf(early ?? file, early === null ? 1 : 0)
      const line = lineOf(ref)
      expect(line.group).toBe('dropped')
      expect(line.proposal).not.toMatchObject({ action: 'delete' })
      expect(await allTransactions()).toHaveLength(1)
    },
  )

  it('MATCH-12.9 a failed Import that wrote the hold’s batch leaves the later line of the other batch new', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const start = new Date('2026-03-03T07:55:12.000Z').getTime()
    const wall = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19)
    // 151 lines up to and including the hold, then the later line, then 150 more: two batches of 151.
    const before = Array.from({ length: 150 }, (_, i) =>
      pay('Lidl', wall(start - (150 - i) * 7 * 60_000), `-${i + 10}.00`),
    )
    const after = Array.from({ length: 150 }, (_, i) =>
      pay('Lidl', wall(start + (i + 1) * 7 * 60_000), `-${i + 200}.00`),
    )
    // The rows' own wall clocks are Berlin's, as `pay` writes them.
    const hold = pay('Lidl', wall(start), '-3.80', {
      State: 'PENDING',
      'Completed Date': '',
      Balance: '',
    })
    const later = pay('Lidl', wall(start + 28_000), '-3.80')
    const file = await dropAnswered('mar.csv', ...before, hold, later, ...after)
    const laterRef = refOf(file, 151)
    const real = w.transactions.writePlannedBatch.bind(w.transactions)
    let calls = 0
    vi.spyOn(w.transactions, 'writePlannedBatch').mockImplementation(async (...args) => {
      calls += 1
      if (calls === 2) throw new Error('disk full')
      return real(...args)
    })
    await expect(store.importSelected()).rejects.toThrow('disk full')
    expect(await allTransactions()).toHaveLength(151)
    // The hold went in with the first batch; the later line stayed staged.
    expect(store.staged.map((l) => l.ref)).toContain(laterRef)
    expect(store.staged.map((l) => l.ref)).not.toContain(refOf(file, 150))
    isNew(laterRef)
  })

  it('MATCH-12.9 the hold removed from the review by Remove file leaves a later line of the same statement new', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const holdFile = await dropAnswered('mar-hold.csv', P)
    const laterFile = await dropAnswered('mar-later.csv', C)
    const later = refOf(laterFile, 0)
    await store.removeFile(holdFile.id)
    expect(store.files.map((f) => f.name)).toEqual(['mar-later.csv'])
    isNew(later)
    await store.importSelected()
    expect(await allTransactions()).toHaveLength(1)
  })

  it('MATCH-12.9 Save now on the hold, then Remove file of its file, leaves the file’s later line gone with it and the hold’s row alone', async () => {
    await textRule('Lidl', GROCERIES)
    await store.load()
    const file = await dropAnswered('mar.csv', P, C)
    const held = refOf(file, 0)
    await store.saveNow(held, editOf(lineOf(held), HOUSEHOLD), NO_ALSO)
    await store.removeFile(file.id)
    expect(store.files).toHaveLength(0)
    expect(store.staged).toHaveLength(0)
    expect(await allTransactions()).toHaveLength(1)
  })
})
