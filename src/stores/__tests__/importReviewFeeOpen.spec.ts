import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { SyncedSettingsRepository } from '@/db/repositories/SyncedSettingsRepository'
import { HOME_ZONE } from '@/db/SyncedSettingKey'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import type { ShortId } from '@/db/shortId'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { closeWorld, newWorld, type World } from '@/import/__tests__/commitWorld'
import {
  BERLIN,
  INTEREST,
  REVOLUT,
  TAXES,
} from '@/import/__tests__/reviewFixtures'
import type { KeptEdit, ReviewLine } from '@/import/types'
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

const written = async () => (await w.transactions.listForImport([REVOLUT], '2000-01-01')).length
const REASON = /answer which category the fee on interest \(tax withheld\) goes to first/i

/** The line's own proposal with one part of `category` taking all of it: what the dialog keeps. */
function editOf(ref: string, category: ShortId): KeptEdit {
  const input = store.draftInputOf(ref)!
  return {
    input: {
      ...input,
      categories: [
        { category_id: category, amount__from: input.amount__from, amount__to: input.amount__to },
      ],
    },
    newTags: [],
  }
}

describe('a part waiting on the interest fee question is never dropped nor put into To sort', () => {
  it('STAGE-08.17 Save now refuses an interest line whose fee question is open, with the reason, and keeps it in the review', async () => {
    const [ref] = await dropAnswered('mar.csv', interest(2, '0.31'))
    expect(lineOf(ref!).missing).toEqual(['category', 'tax_category'])
    // The dialog's edit: a category for the one part it shows.
    await expect(store.saveNow(ref!, editOf(ref!, INTEREST), NO_ALSO)).rejects.toThrow(REASON)
    expect(await written()).toBe(0)
    expect(lineOf(ref!).missing).toEqual(['tax_category'])
    expect(store.review!.lines.map((l) => l.ref)).toContain(ref)
  })

  it('STAGE-08.17 Save now with no edit refuses the line too: the tax part does not go into To sort', async () => {
    const [ref] = await dropAnswered('mar.csv', interest(2, '0.31'))
    await expect(store.saveNow(ref!, null, NO_ALSO)).rejects.toThrow(REASON)
    expect(await written()).toBe(0)
  })

  it('STAGE-08.17 Import selected and Import all as is leave a ticked interest line whose fee question is open', async () => {
    const [ref, other] = await dropAnswered(
      'mar.csv',
      interest(2, '0.31'),
      pay('Lidl', '2026-03-05 12:00:00', '-3.00'),
    )
    await store.keep(ref!, editOf(ref!, INTEREST), NO_ALSO)
    await store.setTicked([ref!, other!], true)
    await store.importSelected()
    expect(await written()).toBe(1)
    expect(lineOf(ref!).missing).toEqual(['tax_category'])
    await store.importAllAsIs()
    expect(await written()).toBe(1)
    expect(store.review!.lines.map((l) => l.ref)).toContain(ref)
  })

  it('STAGE-08.17 once the question is answered, a line kept with one part imports with its fee part and the same total', async () => {
    const [ref] = await dropAnswered('mar.csv', interest(2, '0.31'))
    await store.keep(ref!, editOf(ref!, INTEREST), NO_ALSO)
    await store.answerPrompt({ kind: 'tax' }, TAXES)
    expect(lineOf(ref!).missing).toEqual([])
    await store.saveNow(ref!, null, NO_ALSO)
    const [row] = await w.transactions.listForImport([REVOLUT], '2000-01-01')
    expect(row!.amount__to.value).toBe(30)
    expect(row!.categories.map((c) => [c.category_id, c.amount__to.value])).toEqual([
      [INTEREST, 31],
      [TAXES, -1],
    ])
  })
})
