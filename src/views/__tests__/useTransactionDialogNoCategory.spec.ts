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
import { setTag } from '@/transactions/draft'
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
