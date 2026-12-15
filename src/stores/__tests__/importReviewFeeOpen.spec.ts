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
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import { HOME_ZONE } from '@/db/SyncedSettingKey'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { closeWorld, newWorld, type World } from '@/import/__tests__/commitWorld'
import {
  BERLIN,
  FEES,
  GROCERIES,
  HOUSEHOLD,
  INTEREST,
  REVOLUT,
  TAXES,
} from '@/import/__tests__/reviewFixtures'
import { FEE_STAND_IN } from '@/import/keptEdit'
import type { FeeSlot, KeptEdit, ReviewLine } from '@/import/types'
import { useAccountsStore } from '../accounts'
import { useImportStore } from '../importReview'
import { useTagsStore } from '../tags'
import { useTransactionsStore } from '../transactions'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// A fee or interest-fee part waiting on its first-time question (STAGE-08.17, MTKR-312): a part of
// its own, never saved without it nor in "To sort", filled with the answer once given, while a part
// the user gave a category of his own is his. Edits kept before the dialog showed such parts wait
// to be opened again (STAGE-08.18). The import store over a migrated in-memory database and an
// in-memory staging database, behind `@/db/init`. Every statement line is made up.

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
  return rows.map((_, i) => `${file.id}:${i}`)
}

const two = (n: number) => String(n).padStart(2, '0')

/** A completed payment at the Berlin wall clock `started` (booked the same day), its fee in Fee. */
const pay = (text: string, started: string, amount: string, fee = '0.00', type = 'Card Payment') =>
  row({
    Type: type,
    Description: text,
    'Started Date': started,
    'Completed Date': started,
    Amount: amount,
    Fee: fee,
  })

/** A pocket's daily interest on `day` of March 2026, its withheld tax (0.01) in Fee. */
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

const rows = async (): Promise<Transaction[]> =>
  w.transactions.listForImport([REVOLUT], '2000-01-01')
const written = async () => (await rows()).length
/** The row's parts as [category, from in cents, to in cents]. */
const partsOf = (t: Transaction) =>
  t.categories.map((c) => [c.category_id, c.amount__from.value, c.amount__to.value])
/** The parts the line's proposal would write, as `partsOf` gives a row's. */
function proposedParts(ref: string) {
  const p = lineOf(ref).proposal
  if (p === null || (p.action !== 'create' && p.action !== 'revive')) return null
  return p.input.categories.map((c) => [c.category_id, c.amount__from.value, c.amount__to.value])
}
const TAX_REASON = /answer which category the fee on interest \(tax withheld\) goes to first/i
const REOPEN = /open this line again: its fee part was not shown when it was edited/i

/**
 * An edit as the transaction dialog keeps it (MTKR-312; `useTransactionDialogFeeParts.spec.ts`
 * pins the shape to the dialog): `parts` as categories, `waiting` as the fee parts it keeps waiting
 * on their question, the fee slots the line shows. Amounts in cents of the line's currencies.
 */
function dialogEdit(
  ref: string,
  parts: [ShortId | null, number][],
  waiting: [FeeSlot, number][] = [],
  over: Partial<TransactionCreateInput> = {},
): KeptEdit {
  const input = store.draftInputOf(ref)!
  const from = (cents: number) => moneyAmount(cents, 2, input.amount__from.currency)
  const to = (cents: number) => moneyAmount(cents, 2, input.amount__to.currency)
  return {
    input: {
      ...input,
      categories: parts.map(([id, c]) => ({
        category_id: id,
        amount__from: from(c),
        amount__to: to(c),
      })),
      ...over,
    },
    newTags: [],
    ...(waiting.length > 0
      ? { waiting: waiting.map(([slot, c]) => ({ slot, from: from(c), to: to(c) })) }
      : {}),
    fee_slots: store.feeSlotsOf(ref),
  }
}

/** An edit kept before MTKR-312: no fee slots recorded, no part waiting. */
function oldEdit(ref: string, parts: [ShortId | null, number][]): KeptEdit {
  const { fee_slots: _shown, waiting: _waits, ...rest } = dialogEdit(ref, parts)
  return rest
}

// ---------- the rule ----------

describe('a fee part waiting on its question is never dropped nor put into To sort', () => {
  it('STAGE-08.17 Save now refuses an interest line whose fee question is open, with the reason, and keeps it in the review', async () => {
    const [ref] = await dropAnswered('mar.csv', interest(2, '0.31'))
    expect(lineOf(ref!).missing).toEqual(['category', 'tax_category'])
    // The dialog's edit: a category for the main part, the tax part kept waiting.
    const edit = dialogEdit(ref!, [[INTEREST, 31]], [['tax', -1]])
    await expect(store.saveNow(ref!, edit, NO_ALSO)).rejects.toThrow(TAX_REASON)
    expect(await written()).toBe(0)
    expect(lineOf(ref!).missing).toEqual(['tax_category'])
    expect(store.review!.lines.map((l) => l.ref)).toContain(ref)
  })

  it('STAGE-08.17 Save now with no edit refuses the line too: the tax part does not go into To sort', async () => {
    const [ref] = await dropAnswered('mar.csv', interest(2, '0.31'))
    await expect(store.saveNow(ref!, null, NO_ALSO)).rejects.toThrow(TAX_REASON)
    expect(await written()).toBe(0)
  })

  it('STAGE-08.17 Import selected and Import all as is leave a ticked interest line whose fee question is open', async () => {
    const [ref, other] = await dropAnswered(
      'mar.csv',
      interest(2, '0.31'),
      pay('Lidl', '2026-03-05 12:00:00', '-3.00'),
    )
    await store.keep(ref!, dialogEdit(ref!, [[INTEREST, 31]], [['tax', -1]]), NO_ALSO)
    // The other line, an expense, needs a category of its own to go in (STAGE-08.19).
    await store.keep(other!, dialogEdit(other!, [[GROCERIES, 300]]), NO_ALSO)
    await store.setTicked([ref!, other!], true)
    await store.importSelected()
    expect(await written()).toBe(1)
    expect(lineOf(ref!).missing).toEqual(['tax_category'])
    await store.importAllAsIs()
    expect(await written()).toBe(1)
    expect(store.review!.lines.map((l) => l.ref)).toContain(ref)
  })

  it('STAGE-08.17 once the question is answered, the part kept waiting takes the answer: the same total, nothing taken from the other parts', async () => {
    const [ref] = await dropAnswered('mar.csv', interest(2, '0.31'))
    await store.keep(ref!, dialogEdit(ref!, [[INTEREST, 31]], [['tax', -1]]), NO_ALSO)
    await store.answerPrompt({ kind: 'tax' }, TAXES)
    expect(lineOf(ref!).missing).toEqual([])
    expect(proposedParts(ref!)).toEqual([
      [INTEREST, 31, 31],
      [TAXES, -1, -1],
    ])
    await store.saveNow(ref!, null, NO_ALSO)
    const [made] = await rows()
    expect(made!.amount__to.value).toBe(30)
    expect(partsOf(made!)).toEqual([
      [INTEREST, 31, 31],
      [TAXES, -1, -1],
    ])
  })

  it('STAGE-08.17 a guessed interest line kept with its tax part waiting imports that part once, in the answer', async () => {
    // The second line follows the first's Interest (MATCH-14.12): it opens as Interest 0.41 and
    // its tax part, never one part of the net nor a "To sort" part.
    const [a, b] = await dropAnswered('mar.csv', interest(2, '0.31'), interest(3, '0.41'))
    await store.keep(a!, dialogEdit(a!, [[INTEREST, 31]], [['tax', -1]]), NO_ALSO)
    expect(store.draftInputOf(b!)!.categories.map((c) => [c.category_id, c.amount__to.value])).toEqual([
      [INTEREST, 41],
      [FEE_STAND_IN.tax, -1],
    ])
    const note = { description__user: 'touched' }
    await store.keep(b!, dialogEdit(b!, [[INTEREST, 41]], [['tax', -1]], note), NO_ALSO)
    await store.answerPrompt({ kind: 'tax' }, TAXES)
    await store.importSelected()
    const made = (await rows()).find((t) => t.description__user === 'touched')!
    expect(made.amount__to.value).toBe(40)
    expect(partsOf(made)).toEqual([
      [INTEREST, 41, 41],
      [TAXES, -1, -1],
    ])
  })

  it('STAGE-08.17 a guessed payment kept with its fee part waiting imports that part once, in the answer', async () => {
    const [a, b] = await dropAnswered(
      'mar.csv',
      pay('Corner Shop', '2026-03-05 12:00:00', '-23.00', '0.50'),
      pay('Corner Shop', '2026-03-06 12:00:00', '-23.00', '0.50'),
    )
    await store.keep(a!, dialogEdit(a!, [[GROCERIES, 2300]], [['fee', 50]]), NO_ALSO)
    expect(store.draftInputOf(b!)!.categories.map((c) => [c.category_id, c.amount__from.value])).toEqual([
      [GROCERIES, 2300],
      [FEE_STAND_IN.fee, 50],
    ])
    const note = { description__user: 'touched' }
    await store.keep(b!, dialogEdit(b!, [[GROCERIES, 2300]], [['fee', 50]], note), NO_ALSO)
    await store.answerPrompt({ kind: 'fee' }, FEES)
    await store.importSelected()
    const made = (await rows()).find((t) => t.description__user === 'touched')!
    expect(made.amount__from.value).toBe(2350)
    expect(partsOf(made)).toEqual([
      [GROCERIES, 2300, 2300],
      [FEES, 50, 50],
    ])
  })

  it('STAGE-08.17 a fee part the user moved to a category of his own is kept as he chose', async () => {
    await store.answerPrompt({ kind: 'fee' }, FEES)
    const [ref] = await dropAnswered('a.csv', pay('Corner Shop', '2026-03-05 12:00:00', '-23.00', '0.50'))
    await store.keep(ref!, dialogEdit(ref!, [[GROCERIES, 2300], [HOUSEHOLD, 50]]), NO_ALSO)
    await store.saveNow(ref!, null, NO_ALSO)
    expect(partsOf((await rows())[0]!)).toEqual([
      [GROCERIES, 2300, 2300],
      [HOUSEHOLD, 50, 50],
    ])
  })

  it('STAGE-08.17 a fee the user took into the main part is kept as he chose', async () => {
    await store.answerPrompt({ kind: 'fee' }, FEES)
    const [ref] = await dropAnswered('a.csv', pay('Corner Shop', '2026-03-05 12:00:00', '-23.00', '0.50'))
    await store.keep(ref!, dialogEdit(ref!, [[GROCERIES, 2350]]), NO_ALSO)
    await store.saveNow(ref!, null, NO_ALSO)
    expect(partsOf((await rows())[0]!)).toEqual([[GROCERIES, 2350, 2350]])
  })

  it('STAGE-08.17 a Charge line given a category of its own goes in whole in it, the fee question open or answered', async () => {
    const [now, later] = await dropAnswered(
      'a.csv',
      pay('Plan fee', '2026-03-05 12:00:00', '-7.99', '0.00', 'Charge'),
      pay('Plan fee', '2026-03-06 12:00:00', '-7.99', '0.00', 'Charge'),
    )
    // The whole line is its fee part: it opens waiting on the fee question.
    expect(store.draftInputOf(now!)!.categories.map((c) => c.category_id)).toEqual([
      FEE_STAND_IN.fee,
    ])
    await store.saveNow(now!, dialogEdit(now!, [[HOUSEHOLD, 799]]), NO_ALSO)
    await store.keep(later!, dialogEdit(later!, [[HOUSEHOLD, 799]]), NO_ALSO)
    await store.answerPrompt({ kind: 'fee' }, FEES)
    await store.importSelected()
    expect((await rows()).map(partsOf)).toEqual([
      [[HOUSEHOLD, 799, 799]],
      [[HOUSEHOLD, 799, 799]],
    ])
  })

  it('STAGE-08.17 a tax part the user typed into a category of his own is not added again once the question is answered', async () => {
    const [ref] = await dropAnswered('mar.csv', interest(2, '0.31'))
    await store.keep(ref!, dialogEdit(ref!, [[INTEREST, 31], [HOUSEHOLD, -1]]), NO_ALSO)
    // His own parts: nothing waits on the question for this line.
    expect(lineOf(ref!).missing).toEqual([])
    await store.answerPrompt({ kind: 'tax' }, TAXES)
    await store.saveNow(ref!, null, NO_ALSO)
    const [made] = await rows()
    expect(made!.amount__to.value).toBe(30)
    expect(partsOf(made!)).toEqual([
      [INTEREST, 31, 31],
      [HOUSEHOLD, -1, -1],
    ])
  })

  for (const kept of ['by the dialog', 'before the fee part was shown'] as const) {
    it(`STAGE-08.17 STAGE-08.19 a note kept alone (${kept}), the question then answered, shows the fee part in the answer beside a main part with no category, which waits for one`, async () => {
      const [ref] = await dropAnswered('mar.csv', interest(2, '0.31'))
      const note = { description__user: 'a note' }
      // The dialog keeps the main part with no category beside the tax part waiting; an edit kept
      // before the fee part was shown has one part with no category over the net, no fee slots.
      const edit =
        kept === 'by the dialog'
          ? dialogEdit(ref!, [[null, 31]], [['tax', -1]], note)
          : oldEdit(ref!, [[null, 30]])
      await store.keep(
        ref!,
        kept === 'by the dialog' ? edit : { ...edit, input: { ...edit.input, ...note } },
        NO_ALSO,
      )
      expect(lineOf(ref!).missing).toEqual(['category', 'tax_category'])
      await store.answerPrompt({ kind: 'tax' }, TAXES)
      expect(lineOf(ref!).missing).toEqual(['category'])
      expect(proposedParts(ref!)).toEqual([
        [null, 31, 31],
        [TAXES, -1, -1],
      ])
      await store.setTicked([ref!], true)
      await store.importSelected()
      expect(await written()).toBe(0)
      expect(lineOf(ref!).missing).toEqual(['category'])
    })
  }

  it('STAGE-08.17 a fee part kept waiting beside a price typed in another currency takes the answer in the edit\'s own amounts', async () => {
    const [ref] = await dropAnswered('a.csv', pay('Corner Shop', '2026-03-05 12:00:00', '-23.00', '0.50'))
    const usd = (cents: number) => moneyAmount(cents, 2, 'USD')
    const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
    const input = store.draftInputOf(ref!)!
    const edit: KeptEdit = {
      input: {
        ...input,
        amount__to: usd(2600),
        categories: [{ category_id: GROCERIES, amount__from: eur(2300), amount__to: usd(2600) }],
      },
      newTags: [],
      waiting: [{ slot: 'fee', from: eur(50), to: usd(0) }],
      fee_slots: store.feeSlotsOf(ref!),
    }
    await store.keep(ref!, edit, NO_ALSO)
    expect(lineOf(ref!).missing).toEqual(['fee_category'])
    await store.answerPrompt({ kind: 'fee' }, FEES)
    expect(proposedParts(ref!)).toEqual([
      [GROCERIES, 2300, 2600],
      [FEES, 50, 0],
    ])
    await store.saveNow(ref!, null, NO_ALSO)
    const [made] = await rows()
    expect([made!.amount__from, made!.amount__to]).toEqual([eur(2350), usd(2600)])
    expect(partsOf(made!)).toEqual([
      [GROCERIES, 2300, 2600],
      [FEES, 50, 0],
    ])
  })

  it('STAGE-08.17 a line with no category and a price typed in another currency waits: its fee part does not fit, and Save now says to open it again', async () => {
    const [ref] = await dropAnswered('a.csv', pay('Corner Shop', '2026-03-05 12:00:00', '-23.00', '0.50'))
    // Kept from a dialog that showed no fee part (no fee slots): the fee was never shown to him.
    const edit = {
      ...dialogEdit(ref!, [], [], { amount__to: moneyAmount(2600, 2, 'USD') }),
      fee_slots: [],
    }
    await store.answerPrompt({ kind: 'fee' }, FEES)
    await expect(store.saveNow(ref!, edit, NO_ALSO)).rejects.toThrow(
      /open this line again and make its parts add up: its fee part does not fit the amounts you typed/i,
    )
    expect(lineOf(ref!).missing).toContain('fee_fit')
    await store.setTicked([ref!], true)
    await store.importAllAsIs()
    expect(await written()).toBe(0)
  })
})

describe('what the other lines of a text follow', () => {
  it('MATCH-14.12 a line kept with its main part with no category beside the tax leads no follower to the tax category', async () => {
    await store.answerPrompt({ kind: 'tax' }, TAXES)
    const [a, b] = await dropAnswered('mar.csv', interest(2, '0.31'), interest(3, '0.41'))
    // A note kept alone in the dialog: its parts as shown, the main one with no category.
    expect(store.draftInputOf(a!)!.categories.map((c) => c.category_id)).toEqual([null, TAXES])
    const note = { description__user: 'a note' }
    await store.keep(
      a!,
      dialogEdit(
        a!,
        [
          [null, 31],
          [TAXES, -1],
        ],
        [],
        note,
      ),
      NO_ALSO,
    )
    expect(lineOf(b!).guess?.category?.value ?? null).not.toBe(TAXES)
    expect(lineOf(b!).missing).toContain('category')
  })
})

describe('an edit kept before the dialog showed fee parts', () => {
  it('STAGE-08.18 one with the fee left out waits to be opened again, the question open or answered, and opens with the fee part', async () => {
    const [ref] = await dropAnswered('mar.csv', interest(2, '0.31'))
    // The shape MTKR-312 found: one part of the net, made while the question was open.
    await store.keep(ref!, oldEdit(ref!, [[INTEREST, 30]]), NO_ALSO)
    expect(lineOf(ref!).missing).toContain('fee_part')
    await expect(store.saveNow(ref!, null, NO_ALSO)).rejects.toThrow(REOPEN)
    await store.answerPrompt({ kind: 'tax' }, TAXES)
    expect(lineOf(ref!).missing).toContain('fee_part')
    await store.importAllAsIs()
    expect(await written()).toBe(0)
    // Opened again, the dialog shows the plan's parts, the tax part in the answer.
    const shown = store.draftInputOf(ref!)!
    expect(shown.categories.map((c) => [c.category_id, c.amount__to.value])).toContainEqual([
      TAXES,
      -1,
    ])
  })

  it('STAGE-08.18 one with the fee in a part with no category waits to be opened again', async () => {
    const [ref] = await dropAnswered('mar.csv', interest(2, '0.31'))
    await store.keep(
      ref!,
      oldEdit(ref!, [
        [INTEREST, 31],
        [null, -1],
      ]),
      NO_ALSO,
    )
    expect(lineOf(ref!).missing).toContain('fee_part')
    await store.answerPrompt({ kind: 'tax' }, TAXES)
    await store.setTicked([ref!], true)
    await store.importSelected()
    expect(await written()).toBe(0)
  })

  it('STAGE-08.18 one that holds the fee in a part of its own goes in as kept', async () => {
    await store.answerPrompt({ kind: 'fee' }, FEES)
    const [ref] = await dropAnswered('a.csv', pay('Corner Shop', '2026-03-05 12:00:00', '-23.00', '0.50'))
    await store.keep(ref!, oldEdit(ref!, [[GROCERIES, 2300], [HOUSEHOLD, 50]]), NO_ALSO)
    expect(lineOf(ref!).missing).toEqual([])
    await store.saveNow(ref!, null, NO_ALSO)
    expect(partsOf((await rows())[0]!)).toEqual([
      [GROCERIES, 2300, 2300],
      [HOUSEHOLD, 50, 50],
    ])
  })

  it('STAGE-08.18 one with a price typed in another currency and the fee left out waits to be opened again', async () => {
    const [ref] = await dropAnswered('a.csv', pay('Corner Shop', '2026-03-05 12:00:00', '-23.00', '0.50'))
    const usd = moneyAmount(2600, 2, 'USD')
    const old = oldEdit(ref!, [[GROCERIES, 2350]])
    const edit: KeptEdit = {
      ...old,
      input: {
        ...old.input,
        amount__to: usd,
        categories: [{ ...old.input.categories[0]!, amount__to: usd }],
      },
    }
    await expect(store.saveNow(ref!, edit, NO_ALSO)).rejects.toThrow(REOPEN)
    await store.answerPrompt({ kind: 'fee' }, FEES)
    await expect(store.saveNow(ref!, null, NO_ALSO)).rejects.toThrow(REOPEN)
    expect(await written()).toBe(0)
  })
})

describe('a fee adding to a row the user already has waits on its question (MTKR-317)', () => {
  /** A row the user typed by hand on Revolut EUR at the Berlin wall clock `at`, all in `category`. */
  function typedRow(
    direction: 'in' | 'out',
    cents: number,
    category: ShortId,
    at: [string, string],
  ): Promise<Transaction> {
    const amount = moneyAmount(cents, 2, 'EUR')
    return w.transactions.create({
      account_id__from: direction === 'out' ? REVOLUT : null,
      account_id__to: direction === 'in' ? REVOLUT : null,
      amount__from: amount,
      amount__to: amount,
      transaction_at: momentFromWallSeconds(at[0], at[1], BERLIN),
      transaction_at_source: 'typed',
      date_override: null,
      tags: [],
      categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
      merchant_id: null,
      location_lat: null,
      location_lon: null,
      location_id: null,
      journey_id: null,
      description__user: null,
      description__auto: null,
    })
  }
  /** The user's income of 0.30 € on 2 Mar at 03:10, in Interest: the net of `interest(2, '0.31')`. */
  const typedNetInterest = () => typedRow('in', 30, INTEREST, ['2026-03-02', '03:10:00'])

  it('STAGE-08.17 an interest line adding to a net income row waits on the tax question: Save now, Import selected and Import all as is leave it, and the row stays as typed', async () => {
    const typed = await typedNetInterest()
    const [ref] = await dropAnswered('mar.csv', interest(2, '0.31'))
    expect(lineOf(ref!)).toMatchObject({
      group: 'waits',
      missing: ['tax_category'],
      proposal: { action: 'add', transaction_id: typed.id },
    })
    await expect(store.saveNow(ref!, null, NO_ALSO)).rejects.toThrow(TAX_REASON)
    await store.setTicked([ref!], true)
    await store.importSelected()
    await store.importAllAsIs()
    expect(store.review!.lines.map((l) => l.ref)).toContain(ref)
    const [row] = await rows()
    expect(await written()).toBe(1)
    expect(row!.updated_at_utc).toEqual(typed.updated_at_utc)
    expect(partsOf(row!)).toEqual([[INTEREST, 30, 30]])
  })

  it('STAGE-08.17 MATCH-06.8 once the tax question is answered, the interest line adds its tax to the row the user typed: Interest takes the gross, the tax a part of its own, the total stays the net', async () => {
    const typed = await typedNetInterest()
    const [ref] = await dropAnswered('mar.csv', interest(2, '0.31'))
    await store.answerPrompt({ kind: 'tax' }, TAXES)
    expect(lineOf(ref!)).toMatchObject({ group: 'adds', missing: [], ticked: true })
    await store.importSelected()
    const [row] = await rows()
    expect(await written()).toBe(1)
    expect(row!.id).toBe(typed.id)
    expect([row!.amount__from.value, row!.amount__to.value]).toEqual([30, 30])
    expect(partsOf(row!)).toEqual([
      [INTEREST, 31, 31],
      [TAXES, -1, -1],
    ])
  })

  it('STAGE-08.17 MATCH-06.3 a payment adding to the expense the user typed, fee included, waits on the fee question the same way, then splits the fee off', async () => {
    // Money out already did so before MTKR-317; Save now now names the question it waits for.
    const typed = await typedRow('out', 2350, GROCERIES, ['2026-03-05', '12:00:00'])
    const [ref] = await dropAnswered(
      'mar.csv',
      pay('Corner Shop', '2026-03-05 12:00:00', '-23.00', '0.50'),
    )
    expect(lineOf(ref!)).toMatchObject({
      group: 'waits',
      missing: ['fee_category'],
      proposal: { action: 'add', transaction_id: typed.id },
    })
    await expect(store.saveNow(ref!, null, NO_ALSO)).rejects.toThrow(
      /^Not saved: answer which category fees go to first\.$/,
    )
    await store.setTicked([ref!], true)
    await store.importSelected()
    await store.importAllAsIs()
    expect(partsOf((await rows())[0]!)).toEqual([[GROCERIES, 2350, 2350]])
    await store.answerPrompt({ kind: 'fee' }, FEES)
    await store.saveNow(ref!, null, NO_ALSO)
    const [row] = await rows()
    expect(await written()).toBe(1)
    expect([row!.id, row!.amount__from.value]).toEqual([typed.id, 2350])
    expect(partsOf(row!)).toEqual([
      [GROCERIES, 2300, 2300],
      [FEES, 50, 50],
    ])
  })
})
