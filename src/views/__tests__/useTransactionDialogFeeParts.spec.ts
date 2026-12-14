import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref, type EffectScope } from 'vue'
import {
  CURRENT_PART,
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
import { REOPENED_HINT } from '@/import/review'
import type { KeptEdit } from '@/import/types'
import { setTag } from '@/transactions/draft'
import { mainSide } from '@/transactions/draftAmounts'
import { addPart, removePart, typePartAmount } from '@/transactions/draftSplit'
import { useTransactionDialog, type DialogTarget } from '../useTransactionDialog'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The transaction dialog on an imported line whose fee or interest-fee part waits on its
// first-time question (STAGE-04.16, MTKR-312): that part is a part of its own, with no category and
// its question named, kept as waiting by Keep for import; and an edit kept before such parts were
// shown opens again with them (STAGE-08.18). Over the Import page's harness, its fee and tax
// answers taken back: every line made up.

let h: ImportHarness
let scope: EffectScope
let dialog: ReturnType<typeof useTransactionDialog>
const target = ref<DialogTarget | null>(null)
const NO_ALSO = { always: false }

beforeEach(async () => {
  h = await setupImportHarness()
  // The harness answers the fee and tax questions: here they are open.
  for (const r of await held.importRules!.list())
    if (r.pattern.type === 'fee' || r.pattern.type === 'tax') await held.importRules!.remove(r.id)
  await h.store.load()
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

/** A pocket's daily interest on `day` of November 2026, 0.01 tax withheld in Fee. */
const interest = (day: number, amount: string) =>
  row({
    Type: 'Interest',
    Description: `Net interest paid to 'Trip fund' for Nov ${day}, 2026`,
    'Started Date': `2026-11-${String(day).padStart(2, '0')} 03:10:00`,
    'Completed Date': `2026-11-${String(day).padStart(2, '0')} 03:10:00`,
    Amount: amount,
    Fee: '0.01',
  })
const charge = (day: number) =>
  row({
    Type: 'Charge',
    Description: 'Plan fee',
    'Started Date': `2026-11-${String(day).padStart(2, '0')} 12:00:00`,
    'Completed Date': `2026-11-${String(day).padStart(2, '0')} 12:00:00`,
    Amount: '-7.99',
  })

/** Drops the rows as one CSV with its Current part answered; their refs. */
async function dropAnswered(...rows: string[]): Promise<string[]> {
  const file = await h.drop(csv(...rows), 'fees.csv')
  await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
  return rows.map((_, i) => `${file.id}:${i}`)
}

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const partsOfDraft = () =>
  dialog.draft.value!.parts.map((p) => [p.categoryId, p.amount.from?.value ?? p.amount.to?.value])
const rowsNow = () => held.transactions!.listForImport([h.ids.revolut], '2000-01-01')
const TAX_QUESTION = 'Which category does the fee on interest (tax withheld) go to?'

describe('a fee part waiting on its question in the dialog', () => {
  it('STAGE-04.16 an interest line whose tax question is open opens with its tax part as a part of its own, with no category and the question named', async () => {
    const [ref] = await dropAnswered(interest(2, '0.31'))
    const line = await openLine(ref!)
    expect(line.waiting).toEqual([
      {
        id: FEE_STAND_IN.tax,
        slot: 'tax',
        name: 'Fee on interest (tax withheld), no category yet',
        hint: expect.stringContaining(TAX_QUESTION),
      },
    ])
    const d = dialog.draft.value!
    // Never merged into the main part: a split of the main part and the tax part.
    expect(d.split).toBe(true)
    expect(d.parts.find((p) => p.categoryId === FEE_STAND_IN.tax)).toBeDefined()
    expect(d.standIns).toEqual([
      { id: FEE_STAND_IN.tax, name: line.waiting![0]!.name, hint: line.waiting![0]!.hint },
    ])
    expect(dialog.resolved.value!.split!.parts.map((p) => p.categoryId)).toContain(
      FEE_STAND_IN.tax,
    )
    // Kept with a note: the tax part waits, as a waiting part and never as a category.
    dialog.change((x) => ({ ...x, description: 'a note' }))
    const edit = await dialog.keep()
    expect(edit.waiting).toEqual([{ slot: 'tax', from: eur(-1), to: eur(-1) }])
    expect(edit.input.categories.map((c) => c.category_id)).not.toContain(FEE_STAND_IN.tax)
    expect(edit.fee_slots).toEqual(['tax'])
    await h.store.keep(ref!, edit, NO_ALSO)
    expect(h.lineOf(ref!).missing).toEqual(['category', 'tax_category'])
  })

  it('STAGE-04.16 once the question is answered, the part kept waiting opens in the answer, as Import writes it', async () => {
    const [first, second] = await dropAnswered(interest(2, '0.31'), interest(3, '0.41'))
    // The first line kept as Interest: the second follows it (MATCH-14.12).
    const lead: KeptEdit = {
      input: {
        ...h.store.draftInputOf(first!)!,
        categories: [{ category_id: h.ids.interest, amount__from: eur(31), amount__to: eur(31) }],
      },
      newTags: [],
      waiting: [{ slot: 'tax', from: eur(-1), to: eur(-1) }],
      fee_slots: ['tax'],
    }
    await h.store.keep(first!, lead, NO_ALSO)
    await openLine(second!)
    expect(partsOfDraft()).toEqual([
      [h.ids.interest, 41],
      [FEE_STAND_IN.tax, -1],
    ])
    dialog.change((x) => ({ ...x, description: 'touched' }))
    await h.store.keep(second!, await dialog.keep(), NO_ALSO)
    await h.store.answerPrompt({ kind: 'tax' }, h.ids.taxes)
    // The dialog shows what Import writes now: the tax part in Taxes, not a part of the net.
    await openLine(second!)
    expect(partsOfDraft()).toEqual([
      [h.ids.interest, 41],
      [h.ids.taxes, -1],
    ])
    await h.store.saveNow(second!, null, NO_ALSO)
    const made = (await rowsNow()).find((t) => t.description__user === 'touched')!
    expect(made.categories.map((c) => [c.category_id, c.amount__to.value])).toEqual([
      [h.ids.interest, 41],
      [h.ids.taxes, -1],
    ])
  })

  it('STAGE-04.16 a Charge line whose fee question is open opens with no category and the question named; a category picked is its own', async () => {
    const [ref] = await dropAnswered(charge(5))
    const line = await openLine(ref!)
    expect(dialog.draft.value!.split).toBe(false)
    expect(dialog.resolved.value!.category.value).toBeNull()
    expect(line.hints.category?.text).toContain('Which category do fees go to?')
    dialog.change((x) => setTag(x, 'category', h.ids.household))
    const edit = await dialog.keep()
    expect(edit.input.categories.map((c) => [c.category_id, c.amount__from.value])).toEqual([
      [h.ids.household, 799],
    ])
    expect(edit.waiting).toBeUndefined()
    expect(edit.fee_slots).toEqual(['fee'])
    // The fee question is still open: the line is the user's choice and goes in.
    await h.store.saveNow(ref!, edit, NO_ALSO)
    expect((await rowsNow()).map((t) => t.categories.map((c) => c.category_id))).toEqual([
      [h.ids.household],
    ])
  })

  it('STAGE-04.16 the tax part given a category of its own in the dialog is kept as typed, waiting on nothing', async () => {
    const [ref] = await dropAnswered(interest(2, '0.31'))
    await openLine(ref!)
    const side = mainSide(dialog.draft.value!.kind)
    dialog.change((x) => addPart(x, h.ids.household))
    dialog.change((x) => typePartAmount(x, h.ids.household, side, eur(-1)))
    dialog.change((x) => removePart(x, FEE_STAND_IN.tax))
    const edit = await dialog.keep()
    expect(edit.waiting).toBeUndefined()
    expect(edit.input.categories.map((c) => [c.category_id, c.amount__to.value])).toContainEqual([
      h.ids.household,
      -1,
    ])
    await h.store.keep(ref!, edit, NO_ALSO)
    expect(h.lineOf(ref!).missing).not.toContain('tax_category')
  })
})

describe('an edit kept before the dialog showed fee parts', () => {
  it('STAGE-08.18 opens again with its fee part shown and the reason; kept again, it waits only on the question', async () => {
    const [ref] = await dropAnswered(interest(2, '0.31'))
    // The shape MTKR-312 found: one part of the net, kept with no fee slots.
    const old: KeptEdit = {
      input: {
        ...h.store.draftInputOf(ref!)!,
        categories: [{ category_id: h.ids.interest, amount__from: eur(30), amount__to: eur(30) }],
      },
      newTags: [],
    }
    await h.store.keep(ref!, old, NO_ALSO)
    expect(h.lineOf(ref!).missing).toContain('fee_part')
    const line = await openLine(ref!)
    expect(line.hints.amount?.text).toBe(REOPENED_HINT.fee_part)
    expect(partsOfDraft()).toContainEqual([FEE_STAND_IN.tax, -1])
    await h.store.keep(ref!, await dialog.keep(), NO_ALSO)
    expect(h.lineOf(ref!).missing).not.toContain('fee_part')
    expect(h.lineOf(ref!).missing).toContain('tax_category')
  })
})
