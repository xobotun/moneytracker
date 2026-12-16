import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { held } from '@/components/budgets/__tests__/dbInitMock'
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
import { asShortId, type ShortId } from '@/db/shortId'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { closeWorld, newWorld, type World } from '@/import/__tests__/commitWorld'
import {
  BERLIN,
  FEES,
  GROCERIES,
  HOUSEHOLD,
  INTEREST,
  REVOLUT,
  REWE,
  TAXES,
} from '@/import/__tests__/reviewFixtures'
import { fakePdfjs, page, row as pdfRow } from '@/import/__tests__/runFixtures'
import { compareRuns, type PdfjsLike } from '@/import/pdfText'
import type { KeptEdit, ReviewLine, TextRun } from '@/import/types'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import { useAccountsStore } from '../accounts'
import { useImportStore } from '../importReview'
import { useTagsStore } from '../tags'
import { useTransactionsStore } from '../transactions'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

const mocks = vi.hoisted(() => ({ pdfjs: null as PdfjsLike | null }))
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

// A choice kept on one staged line is guessed for the other lines of the review with the same
// bank text (MATCH-14.12 to MATCH-14.16): worked out by the review, never written to the other
// lines. The import store over a migrated in-memory database and an in-memory staging database,
// behind `@/db/init`. Every statement line is made up.

const CURRENT = 'revolut-csv|Current|EUR|'
const SEEDED = '2026-10-01T09:00:00.000Z'
const NO_ALSO = { always: false }
const WAITS_FOR_TAX =
  'Waits for the question above the review: “Which category does the fee on interest (tax withheld) go to?” One answer there frees every line that waits for it.'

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
  // The lines are Berlin wall clocks, read in the home zone.
  await new SyncedSettingsRepository(w.db).set(HOME_ZONE, BERLIN)
  store = useImportStore()
  await store.load()
})

afterEach(async () => {
  for (const s of [store, useTransactionsStore(), useAccountsStore(), useTagsStore()]) s.$dispose()
  await new Promise((resolve) => setTimeout(resolve, 10))
  vi.restoreAllMocks()
  for (const key of Object.keys(held) as (keyof typeof held)[]) held[key] = null
  mocks.pdfjs = null
  await closeWorld(w)
})

// ---------- the world ----------

const fileOf = (name: string, text: string) => new File([text], name, { type: 'text/csv' })

/** Drops a CSV and answers its Current part: Revolut EUR. */
async function dropAnswered(name: string, ...rows: string[]) {
  await store.addFiles([fileOf(name, csv(...rows))])
  const file = store.files.find((f) => f.name === name)!
  await store.answerPart(file.id, CURRENT, { account_id: REVOLUT })
  const refs = rows.map((_, i) => `${file.id}:${i}`)
  return refs
}

const PDF_CURRENT = 'revolut-pdf|Current|EUR|'

/** Drops a made-up account PDF of March 2026 holding `rows` and answers its Current part: Revolut EUR. */
async function dropPdfAnswered(name: string, rows: Parameters<typeof page>[1]) {
  const run = (text: string, x: number, y: number, size: number): TextRun => ({
    page: 1,
    x,
    y,
    size,
    width: text.length * size * 0.5,
    text,
  })
  mocks.pdfjs = fakePdfjs([
    [
      ...page(1, rows),
      run('Revolut Bank UAB', 365, 760, 8),
      run('Account transactions from March 1, 2026 to March 31, 2026', 40, 725, 12),
    ].sort(compareRuns),
  ])
  const bytes = new TextEncoder().encode(`%PDF-1.7\n${name}`)
  await store.addFiles([new File([bytes], name, { type: 'application/pdf' })])
  const file = store.files.find((f) => f.name === name)!
  await store.answerPart(file.id, PDF_CURRENT, { account_id: REVOLUT })
  return rows.map((_, i) => `${file.id}:${i}`)
}

const two = (n: number) => String(n).padStart(2, '0')

/** A completed card payment at the Berlin wall clock `started` (booked the same day). */
const pay = (text: string, started: string, amount: string, type = 'Card Payment') =>
  row({
    Type: type,
    Description: text,
    'Started Date': started,
    'Completed Date': started,
    Amount: amount,
  })

/** A pocket's daily interest on `day` of March 2026, its withheld tax in Fee. */
const interest = (day: number, amount: string) =>
  row({
    Type: 'Interest',
    Description: `Net interest paid to 'Trip fund' for Mar ${day}, 2026`,
    'Started Date': `2026-03-${two(day)} 03:10:00`,
    'Completed Date': `2026-03-${two(day)} 03:10:00`,
    Amount: amount,
    Fee: '0.01',
  })

function lineOf(ref: string): ReviewLine {
  const line = store.review!.lines.find((l) => l.ref === ref || l.refs.includes(ref))
  if (!line) throw new Error(`no review line holds ${ref}`)
  return line
}
const inputOf = (ref: string): TransactionCreateInput => {
  const p = lineOf(ref).proposal
  if (p === null || (p.action !== 'create' && p.action !== 'revive')) throw new Error('no create')
  return p.input
}
const choiceOf = (ref: string) => store.staged.find((l) => l.ref === ref)!.choice
const categoriesOf = (ref: string) => inputOf(ref).categories.map((c) => c.category_id)

/** The line's own proposal with one part of `category` (all of it), as the dialog keeps it. */
function editOf(
  ref: string,
  category: ShortId | null,
  over: Partial<TransactionCreateInput> = {},
): KeptEdit {
  const input = inputOf(ref)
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

/** The source a guess names when it follows the choice kept on the line `ref`. */
const followed = (ref: string, day: string) => ({
  kind: 'staged_choice',
  line_id: lineOf(ref).key!.id,
  day,
})

async function liveRule(rule: ImportRuleInput): Promise<void> {
  await w.db.transaction((tx) => w.rules.saveIn(tx, [rule], SEEDED))
}

// ---------- the category ----------

describe('a choice spreads to the lines of its text', () => {
  it('MATCH-14.12 a category kept on one line is guessed for the other lines of its text, also while they wait on the tax question', async () => {
    const [first, second, third, other] = await dropAnswered(
      'mar.csv',
      interest(2, '0.31'),
      interest(3, '0.32'),
      interest(4, '0.33'),
      pay('Lidl', '2026-03-05 12:00:00', '-3.00'),
    )
    // The tax question is not answered: each interest line lacks its category and the tax's.
    expect(lineOf(second!).missing).toEqual(['category', 'tax_category'])
    await store.keep(first!, editOf(first!, INTEREST), NO_ALSO)
    for (const ref of [second!, third!]) {
      expect(lineOf(ref).guess?.category).toEqual({
        value: INTEREST,
        source: followed(first!, '2026-03-02'),
      })
      expect(lineOf(ref).missing).toEqual(['tax_category'])
      expect(categoriesOf(ref)).toContain(INTEREST)
      // Worked out by the review: nothing is written on the line itself.
      expect(choiceOf(ref)).toBeNull()
    }
    // Another text is left as it was.
    expect(lineOf(other!).missing).toEqual(['category'])
    expect(lineOf(other!).guess?.category).toBeNull()
    // With the tax answered, they lack nothing: New, ticked, the tax in its own part.
    await store.answerPrompt({ kind: 'tax' }, TAXES)
    expect(lineOf(second!)).toMatchObject({ group: 'new', missing: [], ticked: true })
    expect(categoriesOf(second!).sort()).toEqual([INTEREST, TAXES].sort())
  })

  it('STAGE-07.8 a line that follows a category but waits on the tax question says it waits for that question above, which one answer settles for every such line', async () => {
    const [first, second, third] = await dropAnswered(
      'mar.csv',
      interest(2, '0.31'),
      interest(3, '0.32'),
      interest(4, '0.33'),
    )
    // Before any category it lacks its own as well, and says both.
    expect(lineOf(second!).why).toBe(`No category yet. ${WAITS_FOR_TAX}`)
    await store.keep(first!, editOf(first!, INTEREST), NO_ALSO)
    // Following Interest, only the question is left: the words name it, never a category.
    for (const ref of [second!, third!])
      expect(lineOf(ref)).toMatchObject({
        group: 'waits',
        missing: ['tax_category'],
        why: WAITS_FOR_TAX,
      })
    expect(store.prompts).toEqual([{ kind: 'tax' }])
    await store.answerPrompt({ kind: 'tax' }, TAXES)
    for (const ref of [second!, third!])
      expect(lineOf(ref)).toMatchObject({ group: 'new', missing: [] })
  })

  it('MATCH-14.19 a choice kept on a line that now shows as another leads its text while that line waits on it, and none once "Update it" leaves it unused', async () => {
    const pending = row({
      Type: 'Card Payment',
      Description: 'Kiosk',
      'Started Date': '2026-03-04 12:00:00',
      'Completed Date': '',
      Amount: '-5.00',
      State: 'PENDING',
      Balance: '',
    })
    const [first, second, waiting] = await dropAnswered(
      'pending.csv',
      pay('Kiosk', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-03 12:00:00', '-4.00'),
      pending,
    )
    await store.keep(waiting!, editOf(waiting!, HOUSEHOLD), NO_ALSO)
    expect(lineOf(first!).guess?.category?.value).toBe(HOUSEHOLD)
    // The next export has the payment completed: the pending line shows as it, which waits on the
    // edit kept of the pending line (STAGE-06.9).
    const [done] = await dropAnswered('completed.csv', pay('Kiosk', '2026-03-04 12:00:00', '-5.00'))
    expect(lineOf(done!)).toMatchObject({
      ref: done,
      merged: [waiting],
      group: 'waits',
      reason: 'pending_edited',
    })
    // The choice still leads its text, named by the line now shown.
    for (const ref of [first!, second!])
      expect(lineOf(ref).guess?.category).toEqual({
        value: HOUSEHOLD,
        source: followed(done!, '2026-03-04'),
      })
    // "Update it" takes the bank's line: the edit is no longer used, and leads no line.
    await store.decide(done!, { kind: 'update_pending', overwrite: true })
    for (const ref of [first!, second!]) {
      expect(lineOf(ref).guess?.category).toBeNull()
      expect(lineOf(ref).missing).toEqual(['category'])
    }
  })

  it('MATCH-14.19 a choice kept on a PDF line that now shows as its CSV line leads its text while that line waits on it, and none once "Update it" leaves it unused', async () => {
    // The account PDF books three Kiosk payments; none has a category of its own.
    const card = ['Card: ******1234']
    const [first, second, booked] = await dropPdfAnswered('mar.pdf', [
      pdfRow('Mar 2, 2026', 'Kiosk', { out: '€3.00', balance: '€97.00', sub: card }),
      pdfRow('Mar 3, 2026', 'Kiosk', { out: '€4.00', balance: '€93.00', sub: card }),
      pdfRow('Mar 4, 2026', 'Kiosk', { out: '€5.00', balance: '€88.00', sub: card }),
    ])
    expect(lineOf(first!)).toMatchObject({ missing: ['category'] })
    await store.keep(booked!, editOf(booked!, HOUSEHOLD), NO_ALSO)
    for (const ref of [first!, second!])
      expect(lineOf(ref).guess?.category).toEqual({
        value: HOUSEHOLD,
        source: followed(booked!, '2026-03-04'),
      })
    // The CSV of the account holds the last payment: its line shows in place of the PDF line,
    // and waits on the edit kept of the PDF line (STAGE-06.9).
    const [shown] = await dropAnswered(
      'mar.csv',
      row({
        Type: 'Card Payment',
        Description: 'Kiosk',
        'Started Date': '2026-03-04 12:00:00',
        'Completed Date': '2026-03-04 12:00:00',
        Amount: '-5.00',
        Balance: '88.00',
      }),
    )
    expect(lineOf(shown!)).toMatchObject({
      ref: shown,
      merged: [booked],
      group: 'waits',
      reason: 'pending_edited',
    })
    // The other PDF lines are no CSV line's: each is still shown as itself.
    for (const ref of [first!, second!]) expect(lineOf(ref)).toMatchObject({ ref, merged: [] })
    // The choice still leads its text, named by the line now shown.
    for (const ref of [first!, second!])
      expect(lineOf(ref).guess?.category).toEqual({
        value: HOUSEHOLD,
        source: followed(shown!, '2026-03-04'),
      })
    // "Update it" takes the bank's line: the edit is no longer used, and leads no line.
    await store.decide(shown!, { kind: 'update_pending', overwrite: true })
    for (const ref of [first!, second!]) {
      expect(lineOf(ref).guess?.category).toBeNull()
      expect(lineOf(ref).missing).toEqual(['category'])
    }
  })

  it('MATCH-14.12 a line with a guess or a kept edit of its own keeps it', async () => {
    // A rule for the text's expenses only: the payment has its guess, the refunds none.
    await liveRule({
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'Kiosk', prefix: false, kind: null, sign: -1 },
      outcome: { category_id: GROCERIES },
    })
    await store.load()
    const [ruled, follower, source, ownEdit] = await dropAnswered(
      'mar.csv',
      pay('Kiosk', '2026-03-01 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-02 12:00:00', '2.00', 'Card Refund'),
      pay('Kiosk', '2026-03-03 12:00:00', '2.50', 'Card Refund'),
      pay('Kiosk', '2026-03-06 12:00:00', '1.50', 'Card Refund'),
    )
    expect(lineOf(ruled!).guess?.category?.source.kind).toBe('rule')
    await store.keep(ownEdit!, editOf(ownEdit!, FEES), NO_ALSO)
    await store.keep(source!, editOf(source!, HOUSEHOLD), NO_ALSO)
    expect(lineOf(follower!).guess?.category).toEqual({
      value: HOUSEHOLD,
      source: followed(source!, '2026-03-03'),
    })
    // The rule's guess stays, and so does the line's own edit.
    expect(lineOf(ruled!).guess?.category).toMatchObject({
      value: GROCERIES,
      source: { kind: 'rule' },
    })
    expect(categoriesOf(ruled!)).toEqual([GROCERIES])
    expect(categoriesOf(ownEdit!)).toEqual([FEES])
  })

  it('MATCH-14.12 a line imported with its choice by Save now still leads the lines of its text left in the review, also the earlier ones, until the review ends', async () => {
    const [first, second, latest] = await dropAnswered(
      'mar.csv',
      pay('Kiosk', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-03 12:00:00', '-4.00'),
      pay('Kiosk', '2026-03-04 12:00:00', '-5.00'),
    )
    const latestId = lineOf(latest!).key!.id
    await store.saveNow(latest!, editOf(latest!, HOUSEHOLD), NO_ALSO)
    expect(store.staged.map((l) => l.ref)).toEqual([first, second])
    // Both are earlier than the line imported: the memory alone (MATCH-14.1) would give them nothing.
    for (const ref of [first!, second!]) {
      expect(lineOf(ref).guess?.category).toEqual({
        value: HOUSEHOLD,
        source: { kind: 'staged_choice', line_id: latestId, day: '2026-03-04' },
      })
      expect(lineOf(ref)).toMatchObject({ group: 'new', missing: [] })
    }
    // Discard ends the review: the same lines staged again are the memory's alone.
    await store.discard()
    const again = await dropAnswered(
      'mar.csv',
      pay('Kiosk', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-03 12:00:00', '-4.00'),
      pay('Kiosk', '2026-03-04 12:00:00', '-5.00'),
    )
    expect(lineOf(again[0]!).guess?.category).toBeNull()
    expect(lineOf(again[0]!)).toMatchObject({ group: 'waits', missing: ['category'] })
  })

  it('MATCH-14.12 a line imported with its choice leads no line once Remove file leaves the review empty', async () => {
    const [, , latest] = await dropAnswered(
      'mar.csv',
      pay('Kiosk', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-03 12:00:00', '-4.00'),
      pay('Kiosk', '2026-03-04 12:00:00', '-5.00'),
    )
    await store.saveNow(latest!, editOf(latest!, HOUSEHOLD), NO_ALSO)
    await store.removeFile(store.files.find((f) => f.name === 'mar.csv')!.id)
    expect(store.staged).toEqual([])
    // A line earlier than the one imported: the memory gives it nothing (MATCH-14.1).
    const [february] = await dropAnswered('feb.csv', pay('Kiosk', '2026-02-10 12:00:00', '-6.00'))
    expect(lineOf(february!).guess?.category).toBeNull()
    expect(lineOf(february!)).toMatchObject({
      group: 'waits',
      missing: ['category'],
      ticked: false,
    })
  })

  it('MATCH-14.12 the lines of a text left behind by an Import keep following a line it took with its choice', async () => {
    const [first, second, latest] = await dropAnswered(
      'mar.csv',
      pay('Kiosk', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-03 12:00:00', '-4.00'),
      pay('Kiosk', '2026-03-04 12:00:00', '-5.00'),
    )
    await store.keep(latest!, editOf(latest!, HOUSEHOLD), NO_ALSO)
    await store.setTicked([first!, second!], false)
    await store.importSelected()
    store.dismissResult()
    expect(store.staged.map((l) => l.ref)).toEqual([first, second])
    expect(categoriesOf(first!)).toEqual([HOUSEHOLD])
    expect(lineOf(second!).guess?.category?.source.kind).toBe('staged_choice')
  })

  it('MATCH-14.17 a line kept with only a note goes on following the choice of its text', async () => {
    const refs = await dropAnswered(
      'mar.csv',
      ...[2, 3, 4, 5, 6].map((day) => pay('Kiosk', `2026-03-0${day} 12:00:00`, `-${day}.00`)),
    )
    const [first, noted, third] = refs as [string, string, string]
    await store.keep(first, editOf(first, HOUSEHOLD), NO_ALSO)
    // The dialog keeps the whole transaction it showed: the followed category, and a note.
    await store.keep(
      noted,
      { input: { ...inputOf(noted), description__user: 'for the flat' }, newTags: [] },
      NO_ALSO,
    )
    await store.keep(first, editOf(first, GROCERIES), NO_ALSO)
    for (const ref of refs.slice(1)) expect(categoriesOf(ref), ref).toEqual([GROCERIES])
    expect(lineOf(noted).guess?.category).toEqual({
      value: GROCERIES,
      source: followed(first, '2026-03-02'),
    })
    expect(inputOf(noted).description__user).toBe('for the flat')
    // A category picked on it is a choice of its own, which the nearer lines follow.
    await store.keep(noted, editOf(noted, FEES), NO_ALSO)
    expect(categoriesOf(noted)).toEqual([FEES])
    expect(categoriesOf(third)).toEqual([FEES])
  })

  it('MATCH-14.12 a follower imports with a category the choice creates, made once', async () => {
    const [first, second] = await dropAnswered(
      'mar.csv',
      pay('Kiosk', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-03 12:00:00', '-4.00'),
    )
    const SNACKS = asShortId('catSnacks001')
    const edit = editOf(first!, SNACKS)
    await store.keep(
      first!,
      { ...edit, newTags: [{ id: SNACKS, input: { kind: 'category', name: 'Snacks' } }] },
      NO_ALSO,
    )
    expect(lineOf(second!)).toMatchObject({ group: 'new', missing: [] })
    // Imported without the line that made the category: the follower makes it.
    await store.setTicked([first!], false)
    await store.importSelected()
    const made = (await w.tags.list()).filter((t) => t.name === 'Snacks')
    expect(made.map((t) => t.id)).toEqual([SNACKS])
    const rows = await w.transactions.listForImport([REVOLUT], '2000-01-01')
    expect(rows.map((t) => t.categories.map((c) => c.category_id))).toEqual([[SNACKS]])
    // The line that made it still makes it with its own Import, once.
    await store.importAllAsIs()
    expect((await w.tags.list()).filter((t) => t.name === 'Snacks')).toHaveLength(1)
  })
})

// ---------- the merchant ----------

describe('a merchant spreads the same way', () => {
  it('MATCH-14.13 the merchant kept on one line is guessed for the other lines of its text that have none, but not where "Create merchant" is ticked', async () => {
    const [first, second, creating] = await dropAnswered(
      'mar.csv',
      pay('Kiosk 24', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk 24', '2026-03-03 12:00:00', '-4.00'),
      pay('Kiosk 24', '2026-03-04 12:00:00', '-5.00'),
    )
    expect(lineOf(second!).guess?.new_merchant).toBe('Kiosk')
    await store.setCreateMerchant(creating!, true)
    const created = inputOf(creating!).merchant_id
    expect(created).not.toBeNull()
    await store.keep(first!, editOf(first!, HOUSEHOLD, { merchant_id: REWE }), NO_ALSO)
    expect(lineOf(second!).guess?.merchant).toEqual({
      value: REWE,
      source: followed(first!, '2026-03-02'),
    })
    // A merchant given, there is no new one to offer.
    expect(lineOf(second!).guess?.new_merchant).toBeNull()
    expect(inputOf(second!).merchant_id).toBe(REWE)
    // "Create merchant" is the user's pick: it stays, while the category follows.
    expect(inputOf(creating!).merchant_id).toBe(created)
    expect(categoriesOf(creating!)).toEqual([HOUSEHOLD])
  })
})

// ---------- following ----------

describe('a guessed line follows its source', () => {
  it('MATCH-14.14 a follower changes with the choice, loses it when the choice is kept with no category, and stops following once it has an edit of its own', async () => {
    const [first, second, third] = await dropAnswered(
      'mar.csv',
      pay('Kiosk', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-03 12:00:00', '-4.00'),
      pay('Kiosk', '2026-03-04 12:00:00', '-5.00'),
    )
    expect(categoriesOf(first!)).toEqual([null])
    await store.keep(first!, editOf(first!, HOUSEHOLD), NO_ALSO)
    expect(categoriesOf(third!)).toEqual([HOUSEHOLD])
    await store.keep(first!, editOf(first!, GROCERIES), NO_ALSO)
    expect(categoriesOf(second!)).toEqual([GROCERIES])
    expect(categoriesOf(third!)).toEqual([GROCERIES])
    // No category is no answer: the others lack a category again.
    await store.keep(first!, editOf(first!, null), NO_ALSO)
    expect(lineOf(third!).guess?.category).toBeNull()
    expect(lineOf(third!)).toMatchObject({ group: 'waits', missing: ['category'] })
    await store.keep(first!, editOf(first!, GROCERIES), NO_ALSO)
    // A follower given an edit of its own keeps it, and is a choice the others may follow.
    await store.keep(second!, editOf(second!, FEES), NO_ALSO)
    expect(categoriesOf(second!)).toEqual([FEES])
    expect(lineOf(second!).guess?.category?.source.kind).not.toBe('staged_choice')
    expect(lineOf(third!).guess?.category).toEqual({
      value: FEES,
      source: followed(second!, '2026-03-03'),
    })
  })

  it('MATCH-14.14 with two choices for one text, a line follows the most alike, then the nearest in time', async () => {
    const [cheap, exact, near, far, dear] = await dropAnswered(
      'mar.csv',
      pay('PAYPAL', '2026-03-02 12:00:00', '-9.99'),
      pay('PAYPAL', '2026-03-03 12:00:00', '-15.49'),
      pay('PAYPAL', '2026-03-05 12:00:00', '-11.00'),
      pay('PAYPAL', '2026-03-18 12:00:00', '-30.00'),
      pay('PAYPAL', '2026-03-20 12:00:00', '-15.49'),
    )
    await store.keep(cheap!, editOf(cheap!, HOUSEHOLD), NO_ALSO)
    await store.keep(dear!, editOf(dear!, GROCERIES), NO_ALSO)
    // The same amount outweighs the nearer day (MATCH-14.2's weights).
    expect(categoriesOf(exact!)).toEqual([GROCERIES])
    // Within 20 % of −9.99 € only: the nearer amount.
    expect(categoriesOf(near!)).toEqual([HOUSEHOLD])
    // Alike to both: the nearer day.
    expect(categoriesOf(far!)).toEqual([GROCERIES])
  })
})

describe('the dialog says how many lines will follow', () => {
  it('MATCH-14.18 counts the lines that will follow an edit, against the choices they follow now', async () => {
    const [first, second, third, last] = await dropAnswered(
      'mar.csv',
      pay('Kiosk', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-03 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-04 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-09 12:00:00', '-3.00'),
    )
    expect(store.followersOf(first!, editOf(first!, HOUSEHOLD))).toBe(3)
    // No category is nothing to follow.
    expect(store.followersOf(first!, editOf(first!, null))).toBe(0)
    await store.keep(last!, editOf(last!, GROCERIES), NO_ALSO)
    expect(categoriesOf(second!)).toEqual([GROCERIES])
    // The 2nd and the 3rd lie nearer the first line than the last: they would follow it instead.
    expect(store.followersOf(first!, editOf(first!, HOUSEHOLD))).toBe(2)
    // The last line has a choice of its own: it follows none.
    expect(store.followersOf(third!, editOf(third!, HOUSEHOLD))).toBe(2)
  })
})

describe('a line kept as an exception', () => {
  it('STAGE-04.18 gives the other lines of its text nothing to follow, and counts no follower', async () => {
    const [first, second, third] = await dropAnswered(
      'mar.csv',
      pay('Kiosk', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-03 12:00:00', '-4.00'),
      pay('Kiosk', '2026-03-04 12:00:00', '-5.00'),
    )
    const odd = { ...editOf(first!, HOUSEHOLD), exception: true }
    expect(store.followersOf(first!, odd)).toBe(0)
    expect(store.followersOf(first!, editOf(first!, HOUSEHOLD))).toBe(2)
    await store.keep(first!, odd, NO_ALSO)
    expect(lineOf(second!).guess?.category?.value ?? null).toBeNull()
    expect(lineOf(third!).guess?.category?.value ?? null).toBeNull()
    expect(categoriesOf(first!)).toEqual([HOUSEHOLD])
    // The same edit without the mark is followed.
    await store.keep(first!, editOf(first!, HOUSEHOLD), NO_ALSO)
    expect(categoriesOf(second!)).toEqual([HOUSEHOLD])
  })

  it('STAGE-04.18 is recorded with the line at Import, kept through a re-edit, and later lines do not learn from it', async () => {
    const [first, later] = await dropAnswered(
      'mar.csv',
      pay('Kiosk', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-09 12:00:00', '-3.00'),
    )
    await store.keep(first!, { ...editOf(first!, HOUSEHOLD), exception: true }, NO_ALSO)
    // The mark is in the kept edit, so the dialog opened again shows it.
    expect(choiceOf(first!)?.edit?.exception).toBe(true)
    await store.setTicked([later!], false)
    await store.importSelected()
    store.dismissResult()
    const [stored] = await w.db.exec<{ decision: string }>(
      'SELECT decision FROM import_lines ORDER BY line_at_utc',
    )
    expect(JSON.parse(stored!.decision).exception).toBe(true)
    // The memory never learns from it: the later line has nothing to go by.
    expect(lineOf(later!).guess?.category ?? null).toBeNull()
  })
})

describe('a refund after an exception payment', () => {
  /** A card payment on `Mar 2` with a reference, imported with `exception` as ticked; then its refund by that reference. */
  async function refundOf(exception: boolean) {
    const card = ['Card: ******1234', 'Reference: REF-1']
    const [paid] = await dropPdfAnswered('pay.pdf', [
      pdfRow('Mar 2, 2026', 'Zalando Berlin', { out: '€20.00', balance: '€80.00', sub: card }),
    ])
    await store.keep(paid!, { ...editOf(paid!, GROCERIES), exception }, NO_ALSO)
    await store.importSelected()
    store.dismissResult()
    const [back] = await dropPdfAnswered('back.pdf', [
      pdfRow('Mar 10, 2026', 'Refund Zalando', {
        in: '€20.00',
        balance: '€100.00',
        sub: card,
      }),
    ])
    return lineOf(back!).guess?.category ?? null
  }

  it('STAGE-04.18 takes the category of the payment it refunds, by reference', async () => {
    expect(await refundOf(false)).toMatchObject({
      value: GROCERIES,
      source: { kind: 'refunded' },
    })
  })

  it('STAGE-04.18 takes nothing from an exception payment, though only its reference ties them', async () => {
    expect(await refundOf(true)).toBeNull()
  })
})

// ---------- what is stored ----------

describe('a choice is no rule', () => {
  it('MATCH-14.16 a choice writes one staged row however many lines follow, and the review over 1,000 lines keeps up', async () => {
    const random = seededRandom(288)
    const texts = ['Kiosk', 'Bakery Hoff', 'Night bus', 'Corner shop', 'Laundry']
    const cases = distinctCases()
    const rows: string[] = []
    for (let i = 0; i < 1000; i++) {
      const text = random.pick(texts)
      const cents = random.int(100, 4000)
      const day = 1 + Math.floor(i / 40)
      const minute = i % 40
      const amount = `-${Math.floor(cents / 100)}.${two(cents % 100)}`
      cases.add(`${text}|${amount}`)
      rows.push(pay(text, `2026-01-${two(day)} 10:${two(minute)}:00`, amount))
    }
    expect(cases.count).toBeGreaterThan(900)
    const refs = await dropAnswered('jan.csv', ...rows)
    const written = vi.spyOn(w.staging, 'updateChoicesIn')
    const chosen = new Map<string, string>()
    const started = performance.now()
    for (const text of texts) {
      const ref = refs.find((r) => store.staged.find((l) => l.ref === r)!.line.text === text)!
      chosen.set(text, ref)
      await store.keep(ref, editOf(ref, HOUSEHOLD), NO_ALSO)
    }
    const elapsed = performance.now() - started
    // One staged row per choice: the 995 lines that follow are worked out, never written.
    expect(written.mock.calls.map(([, updates]) => updates.length)).toEqual(texts.map(() => 1))
    const following = store.review!.lines.filter(
      (l) => l.guess?.category?.source.kind === 'staged_choice',
    )
    expect(following).toHaveLength(1000 - texts.length)
    expect(following.every((l) => l.group === 'new' && l.missing.length === 0)).toBe(true)
    // Five picks, each building the review of 1,000 lines again: the bound leaves room for a slow
    // machine, not for work that grows with the followers times the lines.
    expect(elapsed / texts.length).toBeLessThan(2000)
  }, 120_000)

  it('MATCH-14.16 Import saves no rule for the choice; the followers go in as guessed, by the app', async () => {
    const [first, second] = await dropAnswered(
      'mar.csv',
      pay('Kiosk', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-03 12:00:00', '-4.00'),
    )
    await store.keep(first!, editOf(first!, HOUSEHOLD), NO_ALSO)
    const followerId = lineOf(second!).key!.id
    await store.importAllAsIs()
    // The account question's answer is a rule; the choice of a category is none.
    expect((await w.rules.list()).filter((r) => r.pattern.type === 'text')).toEqual([])
    const rows = await w.transactions.listForImport([REVOLUT], '2000-01-01')
    expect(rows.map((t) => t.categories.map((c) => c.category_id))).toEqual([
      [HOUSEHOLD],
      [HOUSEHOLD],
    ])
    const recorded = (
      await w.lines.inPeriod([REVOLUT], new Date('2000-01-01'), new Date('2100-01-01'))
    ).find((l) => l.id === followerId)!
    const record = recorded.decision!.records[0]!
    expect(record.chosen.by).toBe('app')
    expect(record.proposed.guesses.find((g) => g.field === 'category')).toEqual({
      field: 'category',
      value: HOUSEHOLD,
      source: { kind: 'staged_choice', line_id: expect.any(String), day: '2026-03-02' },
    })
  })
})
