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
import { createTag, setPriceCurrency, setTag, typeAmount } from '@/transactions/draft'
import { mainSide } from '@/transactions/draftAmounts'
import { addPart, applyGapFix, removePart, typePartAmount } from '@/transactions/draftSplit'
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

/** A completed card payment on `day` of November 2026, its fee in Fee. */
const pay = (text: string, day: number, amount: string, fee: string) =>
  row({
    Type: 'Card Payment',
    Description: text,
    'Started Date': `2026-11-${String(day).padStart(2, '0')} 12:00:00`,
    'Completed Date': `2026-11-${String(day).padStart(2, '0')} 12:00:00`,
    Amount: amount,
    Fee: fee,
  })
/** The interest of the pocket `name` on `day` of November 2026, 0.01 tax withheld in Fee. */
const pocket = (name: string, day: number, amount: string) =>
  row({
    Type: 'Interest',
    Description: `Net interest paid to '${name}' for Nov ${day}, 2026`,
    'Started Date': `2026-11-${String(day).padStart(2, '0')} 03:10:00`,
    'Completed Date': `2026-11-${String(day).padStart(2, '0')} 03:10:00`,
    Amount: amount,
    Fee: '0.01',
  })
/** The row's parts as [category, account-side cents]. */
const partsOf = (t: {
  categories: { category_id: string | null; amount__to: { value: number } }[]
}) => t.categories.map((c) => [c.category_id, c.amount__to.value])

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
    expect(d.standIns).toContainEqual({
      id: FEE_STAND_IN.tax,
      name: line.waiting![0]!.name,
      hint: line.waiting![0]!.hint,
    })
    expect(dialog.resolved.value!.split!.parts.map((p) => p.categoryId)).toContain(FEE_STAND_IN.tax)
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

describe('a waiting part in a split', () => {
  it("STAGE-04.16 removing the main part leaves the waiting part a part of its own, never the line's one category", async () => {
    const [ref] = await dropAnswered(pay('Corner Shop', 5, '-23.00', '0.50'))
    await openLine(ref!)
    const main = dialog.draft.value!.parts.find((p) => p.categoryId !== FEE_STAND_IN.fee)!
    dialog.change((x) => removePart(x, main.key))
    const d = dialog.draft.value!
    expect(d.split).toBe(true)
    expect(d.parts.map((p) => p.categoryId)).toEqual([FEE_STAND_IN.fee])
    expect(dialog.resolved.value!.category.value).toBeNull()
    // The parts fall short of the total: nothing is kept, and no fix puts the rest into it.
    await expect(dialog.keep()).rejects.toThrow(/Parts must add up/)
    expect(dialog.resolved.value!.split!.fixes.map((f) => f.key)).not.toContain(FEE_STAND_IN.fee)
    // A category added takes the rest; the fee part still waits.
    dialog.change((x) => addPart(x, h.ids.groceries))
    const fix = dialog.resolved.value!.split!.fixes.find((f) => f.key === h.ids.groceries)!
    dialog.change((x) => applyGapFix(x, dialog.resolved.value!, fix))
    const edit = await dialog.keep()
    expect(edit.input.categories.map((c) => [c.category_id, c.amount__from.value])).toEqual([
      [h.ids.groceries, 2300],
    ])
    expect(edit.waiting).toEqual([{ slot: 'fee', from: eur(50), to: eur(50) }])
  })

  it('STAGE-04.16 STAGE-08.17 removing the waiting part beside the "No category" part leaves the line with no category of its own: kept, its tax part waits again', async () => {
    const [ref] = await dropAnswered(interest(2, '0.31'))
    await openLine(ref!)
    expect(dialog.draft.value!.parts.map((p) => p.categoryId)).toEqual([null, FEE_STAND_IN.tax])
    dialog.change((x) => removePart(x, FEE_STAND_IN.tax))
    // The split ends on the "No category" part: no category, and none made for it.
    expect(dialog.draft.value!.split).toBe(false)
    expect(dialog.resolved.value!.category.value).toBeNull()
    const edit = await dialog.keep()
    expect(edit.input.categories.map((c) => c.category_id)).toEqual([null])
    expect(edit.waiting).toBeUndefined()
    // An edit with no category of its own: the plan's tax part waits beside its main part.
    await h.store.keep(ref!, edit, NO_ALSO)
    expect(h.lineOf(ref!).missing).toEqual(['category', 'tax_category'])
    expect(
      h.store.draftInputOf(ref!)!.categories.map((c) => [c.category_id, c.amount__to.value]),
    ).toEqual([
      [null, 31],
      [FEE_STAND_IN.tax, -1],
    ])
  })

  it("STAGE-04.16 a waiting part is never a new merchant's default category", async () => {
    const [ref, later] = await dropAnswered(
      pay('Corner Shop', 5, '-23.00', '0.50'),
      pay('Corner Shop', 6, '-11.00', '0.00'),
    )
    await openLine(ref!)
    const side = mainSide(dialog.draft.value!.kind)
    const main = dialog.draft.value!.parts.find((p) => p.categoryId !== FEE_STAND_IN.fee)!
    dialog.change((x) => removePart(x, main.key))
    dialog.change((x) => typePartAmount(x, FEE_STAND_IN.fee, side, eur(2350)))
    dialog.change((x) => {
      const made = createTag(x, 'merchant', 'Corner Shop')
      return setTag(made.draft, 'merchant', made.id)
    })
    const edit = await dialog.keep()
    const merchant = edit.newTags.find((t) => t.input.kind === 'merchant')!
    expect(merchant.input.details?.default_category_id ?? null).toBeNull()
    await h.store.keep(ref!, edit, NO_ALSO)
    await h.store.answerPrompt({ kind: 'fee' }, h.ids.fees)
    await h.store.saveNow(ref!, null, NO_ALSO)
    await h.store.setTicked([later!], true)
    await h.store.importSelected()
    expect((await rowsNow()).length).toBe(2)
  })

  it('STAGE-08.17 a Charge line kept with only a note and a price typed in another currency takes the typed amounts for its fee part', async () => {
    const [ref] = await dropAnswered(charge(5))
    await openLine(ref!)
    dialog.change((x) =>
      typeAmount(
        typeAmount(setPriceCurrency(x, 'USD'), 'to', moneyAmount(850, 2, 'USD')),
        'from',
        eur(799),
      ),
    )
    dialog.change((x) => ({ ...x, description: 'a note' }))
    await h.store.keep(ref!, await dialog.keep(), NO_ALSO)
    expect(h.lineOf(ref!).missing).toEqual(['fee_category'])
    await h.store.answerPrompt({ kind: 'fee' }, h.ids.fees)
    await h.store.saveNow(ref!, null, NO_ALSO)
    const [made] = await rowsNow()
    expect(made!.categories.map((c) => [c.category_id, c.amount__from, c.amount__to])).toEqual([
      [h.ids.fees, eur(799), moneyAmount(850, 2, 'USD')],
    ])
  })
})

describe('an edit kept before the dialog showed fee parts', () => {
  /**
   * Two pockets of three interest lines each, the first of each kept as one Interest part of the
   * net with no fee slots, as before MTKR-312: the others follow it (MATCH-14.12).
   */
  async function oldLeaders(): Promise<string[]> {
    const refs = await dropAnswered(
      pocket('Trip fund', 2, '0.31'),
      pocket('Trip fund', 3, '0.41'),
      pocket('Trip fund', 4, '0.51'),
      pocket('Rainy fund', 2, '0.21'),
      pocket('Rainy fund', 3, '0.26'),
      pocket('Rainy fund', 4, '0.36'),
    )
    for (const i of [0, 3]) {
      const input = h.store.draftInputOf(refs[i]!)!
      const net = input.amount__to
      const old: KeptEdit = {
        input: {
          ...input,
          categories: [{ category_id: h.ids.interest, amount__from: net, amount__to: net }],
        },
        newTags: [],
      }
      await h.store.keep(refs[i]!, old, NO_ALSO)
    }
    return refs
  }
  const followed = (refs: string[]) => refs.map((r) => h.lineOf(r).guess?.category?.value ?? null)

  for (const answered of ['before', 'after'] as const) {
    it(`STAGE-08.18 MATCH-14.12 an old leader reopened keeps its main category; kept as shown (tax answered ${answered}), its followers keep it and import as Interest and Taxes`, async () => {
      if (answered === 'before') await h.store.answerPrompt({ kind: 'tax' }, h.ids.taxes)
      const refs = await oldLeaders()
      await openLine(refs[0]!)
      // Opened again: his Interest on the main part, beside the tax part.
      expect(partsOfDraft()).toEqual([
        [h.ids.interest, 31],
        [answered === 'before' ? h.ids.taxes : FEE_STAND_IN.tax, -1],
      ])
      await h.store.keep(refs[0]!, await dialog.keep(), NO_ALSO)
      if (answered === 'after') await h.store.answerPrompt({ kind: 'tax' }, h.ids.taxes)
      const followers = [refs[1]!, refs[2]!, refs[4]!, refs[5]!]
      expect(followed(followers)).toEqual(followers.map(() => h.ids.interest))
      await h.store.importAllAsIs()
      const written = await rowsNow()
      // The reopened leader and the four followers; the other old leader still waits.
      expect(written).toHaveLength(5)
      for (const t of written) {
        expect(partsOf(t)).toEqual([
          [h.ids.interest, t.amount__to.value + 1],
          [h.ids.taxes, -1],
        ])
      }
      expect(h.lineOf(refs[3]!).missing).toContain('fee_part')
    })
  }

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
