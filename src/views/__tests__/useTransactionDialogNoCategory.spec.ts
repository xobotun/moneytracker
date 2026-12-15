import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref, type EffectScope } from 'vue'
import {
  CURRENT_PART,
  RAINY_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { dialogLineOf } from '@/components/import/dialogLine'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { FEE_STAND_IN } from '@/import/keptEdit'
import { setTag, typeAmount } from '@/transactions/draft'
import { NO_CATEGORY_KEY, removePart, typePartAmount } from '@/transactions/draftSplit'
import { useTransactionDialog, type DialogTarget } from '../useTransactionDialog'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The import with no "To sort" (MTKR-291, category-optional design §8): an expense or an income
// line the guesses give no category waits for one, ticked or not; a transfer goes in with none;
// the dialog shows the line's missing category as the split's "No category" part beside a fee
// part waiting on its question, and Keep for import keeps it as a part with no category. Over the
// Import page's harness: every line made up.

let h: ImportHarness
let scope: EffectScope
let dialog: ReturnType<typeof useTransactionDialog>
const target = ref<DialogTarget | null>(null)
const NO_ALSO = { always: false }

beforeEach(async () => {
  h = await setupImportHarness()
  target.value = null
  scope = effectScope()
  dialog = scope.run(() => useTransactionDialog(target, ref<ShortId | null>(null)))!
})
afterEach(async () => {
  scope.stop()
  await teardownImportHarness(h)
})

/** Opens the review line holding `ref` in the dialog and waits for its draft. */
async function openLine(lineRef: string) {
  const line = dialogLineOf(lineRef)
  if (line === null) throw new Error(`no dialog line for ${lineRef}`)
  target.value = null
  await vi.waitFor(() => expect(dialog.draft.value).toBeNull())
  target.value = { mode: 'import', line }
  await vi.waitFor(() => expect(dialog.draft.value).not.toBeNull())
  return line
}

/** Takes back the harness's answer to the fee question: it is open. */
async function feeQuestionOpen() {
  for (const r of await held.importRules!.list())
    if (r.pattern.type === 'fee') await held.importRules!.remove(r.id)
  await h.store.load()
}

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const rowsNow = () => held.transactions!.listForImport([h.ids.revolut], '2000-01-01')
const at = (day: number, time = '12:00:00') => `2026-11-${String(day).padStart(2, '0')} ${time}`

/** A completed card payment on `day` of November 2026, its fee in Fee. */
const pay = (text: string, day: number, amount: string, fee = '0.00') =>
  row({
    Type: 'Card Payment',
    Description: text,
    'Started Date': at(day),
    'Completed Date': at(day),
    Amount: amount,
    Fee: fee,
  })
/** A cash withdrawal on `day` of November 2026. */
const atm = (day: number, amount: string, fee = '0.00') =>
  row({
    Type: 'ATM',
    Description: 'Cash at Linden Square',
    'Started Date': at(day),
    'Completed Date': at(day),
    Amount: amount,
    Fee: fee,
  })
/** A move between Current and the Rainy day pocket on `day`, at 09:00. */
const pocketMove = (product: string, day: number, amount: string) =>
  row({
    Type: 'Transfer',
    Product: product,
    Description: 'To EUR Rainy day',
    'Started Date': at(day, '09:00:00'),
    'Completed Date': at(day, '09:00:00'),
    Amount: amount,
  })

/** Drops the rows as one CSV with its Current (and Rainy day) parts answered; their refs. */
async function dropAnswered(...rows: string[]): Promise<string[]> {
  const file = await h.drop(csv(...rows), 'november.csv')
  await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
  if (h.store.files.find((f) => f.id === file.id)?.parts.some((p) => p.key === RAINY_PART))
    await h.store.answerPart(file.id, RAINY_PART, { account_id: h.ids.rainy })
  return rows.map((_, i) => `${file.id}:${i}`)
}

describe('a line with no category in the dialog', () => {
  it('STAGE-04.16 STAGE-08.17 opens as the split\'s "No category" part beside the fee part that waits; kept, the main part has no category and the fee part waits', async () => {
    await feeQuestionOpen()
    const [ref] = await dropAnswered(pay('Corner Shop', 5, '-23.00', '0.50'))
    expect(h.lineOf(ref!).missing).toEqual(['category', 'fee_category'])
    const line = await openLine(ref!)
    // No "To sort": only the fee part stands in for something.
    expect(line.waiting?.map((w) => w.id)).toEqual([FEE_STAND_IN.fee])
    expect(line.input.categories.map((c) => c.category_id)).toEqual([null, FEE_STAND_IN.fee])
    const d = dialog.draft.value!
    expect(d.split).toBe(true)
    expect(d.parts.map((p) => p.categoryId)).toEqual([null, FEE_STAND_IN.fee])
    expect((d.standIns ?? []).map((s) => s.id)).toEqual([FEE_STAND_IN.fee])

    dialog.change((x) => ({ ...x, description: 'a note' }))
    const edit = await dialog.keep()
    expect(edit.input.categories).toEqual([
      { category_id: null, amount__from: eur(2300), amount__to: eur(2300) },
    ])
    expect(edit.waiting).toEqual([{ slot: 'fee', from: eur(50), to: eur(50) }])
    await h.store.keep(ref!, edit, NO_ALSO)
    expect(h.lineOf(ref!).missing).toEqual(['category', 'fee_category'])
  })

  it('STAGE-08.19 an expense kept with no category keeps a part with no category: it waits, and Save now says it lacks one', async () => {
    const [ref] = await dropAnswered(pay('Corner Shop', 5, '-23.00'))
    await openLine(ref!)
    expect(dialog.resolved.value!.category.value).toBeNull()
    dialog.change((x) => ({ ...x, description: 'a note' }))
    const edit = await dialog.keep()
    expect(edit.input.categories).toEqual([
      { category_id: null, amount__from: eur(2300), amount__to: eur(2300) },
    ])
    await expect(h.store.saveNow(ref!, edit, NO_ALSO)).rejects.toThrow(
      'Kept for import, but not saved: it still lacks a category.',
    )
    expect(h.lineOf(ref!)).toMatchObject({ group: 'waits', missing: ['category'] })
    expect(await rowsNow()).toEqual([])
    // A category picked frees it.
    await openLine(ref!)
    dialog.change((x) => setTag(x, 'category', h.ids.household))
    await h.store.saveNow(ref!, await dialog.keep(), NO_ALSO)
    expect((await rowsNow()).map((t) => t.categories.map((c) => c.category_id))).toEqual([
      [h.ids.household],
    ])
  })

  it('MATCH-07.7 an ATM withdrawal nothing covers opens with no category and goes in with none', async () => {
    const [ref] = await dropAnswered(atm(6, '-50.00'))
    expect(h.lineOf(ref!).missing).toEqual([])
    await openLine(ref!)
    expect(dialog.draft.value!.split).toBe(false)
    expect(dialog.resolved.value!.category.value).toBeNull()
    dialog.change((x) => ({ ...x, description: 'market money' }))
    const edit = await dialog.keep()
    expect(edit.input.categories).toEqual([
      { category_id: null, amount__from: eur(5000), amount__to: eur(5000) },
    ])
    await h.store.saveNow(ref!, edit, NO_ALSO)
    const [made] = await rowsNow()
    expect(made!.account_id__to).toBe(h.ids.cash)
    expect(made!.categories).toEqual([
      { category_id: null, amount__from: eur(5000), amount__to: eur(5000) },
    ])
  })
})

describe('Import with lines that lack a category', () => {
  it('STAGE-08.19 STAGE-08.2 a ticked expense line with no category stays, by Import selected or Import all as is, while the other lines go in', async () => {
    const [unknown, known, moveOut] = await dropAnswered(
      pay('Corner Shop', 5, '-23.00'),
      pay('Corner Shop', 6, '-11.00'),
      pocketMove('Current', 7, '-40.00'),
      pocketMove('Deposit', 7, '40.00'),
    )
    // The second Corner Shop line follows nothing yet: both lack a category.
    await h.store.setTicked([unknown!], true)
    expect(h.lineOf(unknown!)).toMatchObject({ ticked: true, missing: ['category'] })
    const staged = (ref: string) =>
      h.store.review!.lines.some((l) => l.ref === ref || l.refs.includes(ref))
    await h.store.importSelected()
    // The move between own accounts went in; the ticked line that lacks a category stayed.
    expect(staged(unknown!)).toBe(true)
    expect(staged(moveOut!)).toBe(false)
    expect((await rowsNow()).map((t) => t.categories.map((c) => c.category_id))).toEqual([[null]])
    await h.store.importAllAsIs()
    expect([staged(unknown!), staged(known!)]).toEqual([true, true])
    expect(h.lineOf(unknown!).missing).toEqual(['category'])
    expect(await rowsNow()).toHaveLength(1)
  })

  it('MATCH-08.5 STAGE-07.1 a move between own accounts with nothing remembered goes in with no category, and no question is asked', async () => {
    const [out] = await dropAnswered(
      pocketMove('Current', 7, '-40.00'),
      pocketMove('Deposit', 7, '40.00'),
    )
    expect(h.lineOf(out!)).toMatchObject({ group: 'pair', missing: [] })
    expect(h.store.review!.prompts).toEqual([])
    await h.store.importAllAsIs()
    const [made] = await rowsNow()
    expect(made!.account_id__from).toBe(h.ids.revolut)
    expect(made!.account_id__to).toBe(h.ids.rainy)
    expect(made!.categories).toEqual([
      { category_id: null, amount__from: eur(4000), amount__to: eur(4000) },
    ])
  })
})

describe('the fee part of a transfer in the dialog (MTKR-291)', () => {
  const amdOf = (cents: number) => moneyAmount(cents, 2, 'AMD')
  const rowsOf = () =>
    held.transactions!.listForImport([h.ids.revolut, h.ids.idbank, h.ids.cash], '2000-01-01')
  const parts = (t: {
    categories: { category_id: string | null; amount__from: unknown; amount__to: unknown }[]
  }) => t.categories.map((c) => [c.category_id, c.amount__from, c.amount__to])
  /** A live text rule: lines reading `text` are a transfer with idbank AMD. */
  async function namesIdbank(text: string) {
    const rule = {
      source: null,
      account_id: null,
      pattern: { type: 'text' as const, text, prefix: false, kind: null, sign: null },
      outcome: { other_account_id: h.ids.idbank },
    }
    await held.db!.transaction((tx) =>
      held.importRules!.saveIn(tx, [rule], new Date().toISOString()),
    )
    await h.store.load()
  }

  it('MATCH-07.10 money in from an account in another currency with no rate: what was paid, typed, gives the fee part its share and the moved part the rest', async () => {
    await namesIdbank('Payment from Own Idbank')
    // +100.00 € paid from idbank AMD, 1.20 € of it the fee: 98.80 € arrives; no EUR/AMD rate known.
    const [ref] = await dropAnswered(
      row({
        Type: 'Topup',
        Description: 'Payment from Own Idbank',
        'Started Date': at(5),
        'Completed Date': at(5),
        Amount: '100.00',
        Fee: '1.20',
      }),
    )
    expect(h.lineOf(ref!).missing).toEqual(['rate'])
    await openLine(ref!)
    // 40,000.00 ֏ paid: 400 ֏ to the euro, so the fee of 1.20 € is 480.00 ֏.
    dialog.change((d) => typeAmount(d, 'from', amdOf(4000000)))
    expect(dialog.resolved.value!.blocked).toBeNull()
    expect(dialog.draft.value!.parts.map((p) => [p.categoryId, p.amount.from])).toEqual([
      [null, amdOf(3952000)],
      [h.ids.fees, amdOf(48000)],
    ])
    await h.store.keep(ref!, await dialog.keep(), NO_ALSO)
    expect(h.lineOf(ref!).missing).toEqual([])
    await h.store.importAllAsIs()
    const [made] = await rowsOf()
    expect([made!.amount__from, made!.amount__to]).toEqual([amdOf(4000000), eur(9880)])
    expect(parts(made!)).toEqual([
      [null, amdOf(3952000), eur(9880)],
      [h.ids.fees, amdOf(48000), eur(0)],
    ])
  })

  /** +100.00 € paid from idbank AMD, 1.20 € of it the fee, no EUR/AMD rate: the line's ref. */
  async function moneyIn(): Promise<string> {
    await namesIdbank('Payment from Own Idbank')
    const [ref] = await dropAnswered(
      row({
        Type: 'Topup',
        Description: 'Payment from Own Idbank',
        'Started Date': at(5),
        'Completed Date': at(5),
        Amount: '100.00',
        Fee: '1.20',
      }),
    )
    return ref!
  }
  const farParts = () =>
    dialog.draft.value!.parts.map((p) => [p.categoryId, p.amount.from?.value ?? null])

  it('MATCH-07.10 money in with no rate, the moved part typed as all that was paid: the fee part shows 0, and Keep drops it, as removing it does', async () => {
    const ref = await moneyIn()
    await openLine(ref)
    // The moved part typed first, then the total: typed amounts stay as typed, the fee part 0.
    dialog.change((d) => typePartAmount(d, NO_CATEGORY_KEY, 'from', amdOf(4000000)))
    dialog.change((d) => typeAmount(d, 'from', amdOf(4000000)))
    expect(farParts()).toEqual([
      [null, 4000000],
      [h.ids.fees, 0],
    ])
    expect(dialog.resolved.value!.blocked).toBeNull()
    const edit = await dialog.keep()
    // As the screen shows it: the fee taken into the moved part, never a 0 → 0 fee part.
    expect(edit.input.categories.map((c) => [c.category_id, c.amount__from, c.amount__to])).toEqual(
      [[null, amdOf(4000000), eur(9880)]],
    )
    await h.store.keep(ref, edit, NO_ALSO)
    expect(h.lineOf(ref).missing).toEqual([])
    await h.store.importAllAsIs()
    const [made] = await rowsOf()
    expect(parts(made!)).toEqual([[null, amdOf(4000000), eur(9880)]])
  })

  it('MATCH-07.10 money in with no rate, 0 typed into the fee part: it stays 0, the moved part takes what was paid', async () => {
    const ref = await moneyIn()
    await openLine(ref)
    // The total first: the parts not typed share it.
    dialog.change((d) => typeAmount(d, 'from', amdOf(4000000)))
    expect(farParts()).toEqual([
      [null, 3952000],
      [h.ids.fees, 48000],
    ])
    // 0 typed into the fee part: it stays 0, and the moved part, not typed, takes the rest.
    dialog.change((d) => typePartAmount(d, h.ids.fees, 'from', amdOf(0)))
    expect(farParts()).toEqual([
      [null, 4000000],
      [h.ids.fees, 0],
    ])
    // 0 typed into the moved part too: both typed, nothing is filled again; the parts must add up.
    dialog.change((d) => typePartAmount(d, NO_CATEGORY_KEY, 'from', amdOf(0)))
    expect(farParts()).toEqual([
      [null, 0],
      [h.ids.fees, 0],
    ])
    expect(dialog.resolved.value!.blocked).toMatchObject({ field: 'parts', side: 'from' })
    // Typed back as all that was paid: kept with the fee taken into the moved part.
    dialog.change((d) => typePartAmount(d, NO_CATEGORY_KEY, 'from', amdOf(4000000)))
    const edit = await dialog.keep()
    expect(edit.input.categories.map((c) => [c.category_id, c.amount__from])).toEqual([
      [null, amdOf(4000000)],
    ])
  })

  it('MATCH-07.10 money in with no rate: the parts not typed follow a total typed again', async () => {
    const ref = await moneyIn()
    await openLine(ref)
    dialog.change((d) => typeAmount(d, 'from', amdOf(4000000)))
    dialog.change((d) => typeAmount(d, 'from', amdOf(5000000)))
    // 500 ֏ to the euro now: the fee of 1.20 € is 600.00 ֏.
    expect(farParts()).toEqual([
      [null, 4940000],
      [h.ids.fees, 60000],
    ])
    expect(dialog.resolved.value!.blocked).toBeNull()
  })

  it('MATCH-07.10 money out to an account in another currency with no rate: what arrived, typed, goes to the moved part, the fee part keeping 0', async () => {
    await namesIdbank('To Own Idbank')
    const [ref] = await dropAnswered(
      row({
        Type: 'Transfer',
        Description: 'To Own Idbank',
        'Started Date': at(5),
        'Completed Date': at(5),
        Amount: '-100.00',
        Fee: '1.20',
      }),
    )
    expect(h.lineOf(ref!).missing).toEqual(['rate'])
    await openLine(ref!)
    dialog.change((d) => typeAmount(d, 'to', amdOf(4000000)))
    expect(dialog.resolved.value!.blocked).toBeNull()
    expect(dialog.draft.value!.parts.map((p) => [p.categoryId, p.amount.to])).toEqual([
      [null, amdOf(4000000)],
      [h.ids.fees, amdOf(0)],
    ])
  })

  it('MATCH-07.10 money out with no rate, the moved part typed below what arrived: the fee part keeps 0 on the receiving side, and the parts must add up', async () => {
    await namesIdbank('To Own Idbank')
    const [ref] = await dropAnswered(
      row({
        Type: 'Transfer',
        Description: 'To Own Idbank',
        'Started Date': at(5),
        'Completed Date': at(5),
        Amount: '-200.00',
        Fee: '0.50',
      }),
    )
    await openLine(ref!)
    dialog.change((d) => typeAmount(d, 'to', amdOf(7900000)))
    expect(
      dialog.draft.value!.parts.map((p) => [p.categoryId, p.amount.from, p.amount.to]),
    ).toEqual([
      [null, eur(20000), amdOf(7900000)],
      [h.ids.fees, eur(50), amdOf(0)],
    ])
    // The moved part's arrival typed as 78,000.00 ֏: the fee part takes none of the rest.
    dialog.change((d) => typePartAmount(d, NO_CATEGORY_KEY, 'to', amdOf(7800000)))
    expect(dialog.draft.value!.parts.map((p) => [p.categoryId, p.amount.to])).toEqual([
      [null, amdOf(7800000)],
      [h.ids.fees, amdOf(0)],
    ])
    expect(dialog.resolved.value!.blocked).toMatchObject({ field: 'parts', side: 'to' })
    await expect(dialog.keep()).rejects.toThrow(/Parts must add up/)
  })

  it('STAGE-08.17 MATCH-07.10 the answered fee part removed from a withdrawal stays removed: the fee goes in inside the moved part, as kept', async () => {
    const [ref] = await dropAnswered(atm(6, '-100.00', '2.00'))
    await openLine(ref!)
    expect(dialog.draft.value!.parts.map((p) => p.categoryId)).toEqual([null, h.ids.fees])
    dialog.change((d) => removePart(d, h.ids.fees))
    expect(dialog.draft.value!.split).toBe(false)
    const edit = await dialog.keep()
    expect(edit.input.categories).toEqual([
      { category_id: null, amount__from: eur(10200), amount__to: eur(10000) },
    ])
    await h.store.keep(ref!, edit, NO_ALSO)
    expect(h.lineOf(ref!).missing).toEqual([])
    const p = h.lineOf(ref!).proposal
    expect(p && 'input' in p ? p.input.categories : null).toEqual(edit.input.categories)
    await h.store.importAllAsIs()
    const [made] = await rowsOf()
    expect(made!.categories).toEqual(edit.input.categories)
  })
})

describe('the follower count and a vote for none (MTKR-291)', () => {
  it('MATCH-14.18 MATCH-14.12 counts the lines of the text whose earlier moves voted for none', async () => {
    // A move to Rainy day imported first, with no category: a vote for none for its text.
    await dropAnswered(pocketMove('Current', 7, '-40.00'), pocketMove('Deposit', 7, '40.00'))
    await h.store.importAllAsIs()
    // Three more moves of that text later, each a line of its own on Current.
    const refs = await dropAnswered(
      pocketMove('Current', 20, '-10.00'),
      pocketMove('Current', 21, '-12.00'),
      pocketMove('Current', 22, '-14.00'),
    )
    expect(h.lineOf(refs[1]!).guess?.category).toMatchObject({ value: null })
    const edit = h.editOf(h.lineOf(refs[0]!), h.ids.savings)
    expect(h.store.followersOf(refs[0]!, edit)).toBe(2)
  })
})
