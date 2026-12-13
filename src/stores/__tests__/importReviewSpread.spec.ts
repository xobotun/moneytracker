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
import type { KeptEdit, ReviewLine } from '@/import/types'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import { useAccountsStore } from '../accounts'
import { useImportStore } from '../importReview'
import { useTagsStore } from '../tags'
import { useTransactionsStore } from '../transactions'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// A choice kept on one staged line is guessed for the other lines of the review with the same
// bank text (MATCH-14.12 to MATCH-14.16): worked out by the review, never written to the other
// lines. The import store over a migrated in-memory database and an in-memory staging database,
// behind `@/db/init`. Every statement line is made up.

const CURRENT = 'revolut-csv|Current|EUR|'
const SEEDED = '2026-10-01T09:00:00.000Z'
const NO_ALSO = { always: false }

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
function editOf(ref: string, category: ShortId, over: Partial<TransactionCreateInput> = {}): KeptEdit {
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

  it('MATCH-14.12 once the line it follows is imported, a later line of the text is guessed from it by the memory, an earlier one lacks its category again', async () => {
    const [before, source, after] = await dropAnswered(
      'mar.csv',
      pay('Kiosk', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-03 12:00:00', '-4.00'),
      pay('Kiosk', '2026-03-04 12:00:00', '-5.00'),
    )
    await store.keep(source!, editOf(source!, HOUSEHOLD), NO_ALSO)
    expect(categoriesOf(before!)).toEqual([HOUSEHOLD])
    await store.saveNow(source!, null, NO_ALSO)
    expect(store.staged.map((l) => l.ref)).toEqual([before, after])
    // The memory reads only the imported lines earlier than a line (MATCH-14.1, MATCH-14.3).
    expect(lineOf(after!).guess?.category).toMatchObject({
      value: HOUSEHOLD,
      source: { kind: 'examples' },
    })
    expect(lineOf(before!).guess?.category).toBeNull()
    expect(lineOf(before!)).toMatchObject({ group: 'waits', missing: ['category'] })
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
  it('MATCH-14.14 a follower changes with the choice, loses it when the choice leaves its category on To sort, and stops following once it has an edit of its own', async () => {
    const [first, second, third] = await dropAnswered(
      'mar.csv',
      pay('Kiosk', '2026-03-02 12:00:00', '-3.00'),
      pay('Kiosk', '2026-03-03 12:00:00', '-4.00'),
      pay('Kiosk', '2026-03-04 12:00:00', '-5.00'),
    )
    const toSort = categoriesOf(first!)[0]!
    expect(store.toSortIds.has(toSort)).toBe(true)
    await store.keep(first!, editOf(first!, HOUSEHOLD), NO_ALSO)
    expect(categoriesOf(third!)).toEqual([HOUSEHOLD])
    await store.keep(first!, editOf(first!, GROCERIES), NO_ALSO)
    expect(categoriesOf(second!)).toEqual([GROCERIES])
    expect(categoriesOf(third!)).toEqual([GROCERIES])
    // "To sort" is no answer: the others lack a category again.
    await store.keep(first!, editOf(first!, toSort), NO_ALSO)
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
