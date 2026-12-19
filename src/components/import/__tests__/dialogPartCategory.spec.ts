import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { dialogLineOf } from '@/components/import/dialogLine'
import { button, settle } from '@/components/tags/__tests__/dom'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { DERIVED_CLASS } from '@/components/derived'
import TransactionDialog from '@/components/transactions/dialog/TransactionDialog.vue'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { FEE_STAND_IN } from '@/import/keptEdit'
import type { KeptEdit } from '@/import/types'
import type { KeepAlso } from '@/stores/importReview'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// MTKR-323: in the dialog of an import line, a split part with no category — the interest's main
// part an income still lacks a category for, the tax part waiting on its one-time question, a
// transfer's "No category" part — takes a category from a category picker of its own, where its
// name was (TXN-06.17), instead of offering only Remove. Pavel, 2026-12-15: "I cannot change the
// one of the split categories. It says "no category" – and I cannot change it, only delete?"
// The real dialog over the Import page's harness; every line made up.

let h: ImportHarness
const NO_ALSO = { always: false }
let kept: [string, KeptEdit, KeepAlso][] = []

beforeEach(async () => {
  h = await setupImportHarness()
  kept = []
})
afterEach(async () => {
  await teardownImportHarness(h)
})

/** A pocket's daily interest on 2 Nov 2026: 0.31 gross, 0.01 tax withheld, 0.30 net. */
const interest = row({
  Type: 'Interest',
  Description: "Net interest paid to 'Trip fund' for Nov 2, 2026",
  'Started Date': '2026-11-02 03:10:00',
  'Completed Date': '2026-11-02 03:10:00',
  Amount: '0.31',
  Fee: '0.01',
})
/** A cash withdrawal on 5 Nov 2026: 100.00 into Cash EUR, 2.00 fee. */
const atm = row({
  Type: 'ATM',
  Description: 'Cash at Linden Square',
  'Started Date': '2026-11-05 12:00:00',
  'Completed Date': '2026-11-05 12:00:00',
  Amount: '-100.00',
  Fee: '2.00',
})

/** Takes back the harness's answer to the tax question: it is open. */
async function taxQuestionOpen() {
  for (const r of await held.importRules!.list())
    if (r.pattern.type === 'tax') await held.importRules!.remove(r.id)
  await h.store.load()
}

/** Drops the line as a CSV with its Current part answered; its ref. */
async function dropAnswered(line: string): Promise<string> {
  const file = await h.drop(csv(line), 'november.csv')
  await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
  return `${file.id}:0`
}

/** Opens the review line holding `ref` in the real dialog, as the Import page does. */
async function openDialog(ref: string): Promise<void> {
  const line = dialogLineOf(ref)
  if (line === null) throw new Error(`no dialog line for ${ref}`)
  await h.mount(TransactionDialog, {
    props: {
      target: { mode: 'import', line },
      listAccountId: null,
      onKept: (r: string, e: KeptEdit, a: KeepAlso) => kept.push([r, e, a]),
    },
  })
  await vi.waitFor(() => expect(splitNames().length).toBeGreaterThan(0))
}

/**
 * The split's parts, by what each shows after its icon: a part's name, or its picker's
 * placeholder.
 */
const splitNames = () =>
  [...document.querySelectorAll<HTMLElement>('[data-part-icon]')].map((icon) => {
    const name = icon.nextElementSibling!
    return name.querySelector('input')?.placeholder ?? name.textContent?.trim()
  })

/** The empty category picker of the part with no category, named `name`; null when the part has one. */
const pickerOf = (name: string) =>
  [
    ...document.querySelectorAll<HTMLInputElement>('input[aria-label^="Pick a category for part"]'),
  ].find((input) => input.placeholder === name && input.value === '') ?? null

/** Picks a category in the part `name`'s picker by typing `query` and Enter, as the keyboard does. */
async function pickFor(name: string, query: string): Promise<void> {
  const field = pickerOf(name)!
  field.focus()
  await settle()
  field.value = query
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  field.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }),
  )
  await settle()
}

/** Presses Keep for import and waits for the edit it sends. */
async function keepForImport(): Promise<KeptEdit> {
  button('Keep for import').click()
  await vi.waitFor(() => expect(kept).toHaveLength(1))
  return kept[0]![1]
}

const rowsNow = () => held.transactions!.listForImport([h.ids.revolut], '2000-01-01')
const partsOf = (t: {
  categories: { category_id: string | null; amount__from: { value: number } }[]
}) => t.categories.map((c) => [c.category_id, c.amount__from.value])

describe('a split part with no category in the dialog of an import line', () => {
  it('TXN-06.17 STAGE-08.19 the interest\'s "No category" part takes a category from its own picker: kept, the line lacks nothing and goes in as Interest and Taxes', async () => {
    const ref = await dropAnswered(interest)
    expect(h.lineOf(ref).missing).toEqual(['category'])
    await openDialog(ref)
    expect(splitNames()).toEqual(['No category', 'Taxes'])
    expect(pickerOf('No category')).not.toBeNull()
    // A part with a category keeps its name: no picker.
    expect(pickerOf('Taxes')).toBeNull()

    await pickFor('No category', 'inter')

    expect(splitNames()).toEqual(['Interest', 'Taxes'])
    expect(button('Remove Interest')).toBeTruthy()
    const edit = await keepForImport()
    expect(edit.input.categories.map((c) => [c.category_id, c.amount__to.value])).toEqual([
      [h.ids.interest, 31],
      [h.ids.taxes, -1],
    ])
    await h.store.keep(ref, edit, NO_ALSO)
    expect(h.lineOf(ref).missing).toEqual([])
    await h.store.saveNow(ref, null, NO_ALSO)
    expect((await rowsNow()).map(partsOf)).toEqual([
      [
        [h.ids.interest, 31],
        [h.ids.taxes, -1],
      ],
    ])
  })

  it('STAGE-04.16 STAGE-08.17 TXN-06.17 the tax part waiting on its question takes a category from its own picker: it waits no longer and goes in as picked, the question still open', async () => {
    await taxQuestionOpen()
    const ref = await dropAnswered(interest)
    expect(h.lineOf(ref).missing).toEqual(['category', 'tax_category'])
    await openDialog(ref)
    const waits = 'Fee on interest (tax withheld), no category yet'
    expect(splitNames()).toEqual(['No category', waits])
    expect(pickerOf(waits)).not.toBeNull()
    // Still drawn as no answer, its question as its title, until a category is picked.
    const part = document.querySelector<HTMLElement>('[data-part-waits]')!
    expect(part.classList).toContain(DERIVED_CLASS)
    expect(part.title).toContain('Which category does the fee on interest (tax withheld) go to?')

    await pickFor(waits, 'taxes')
    await pickFor('No category', 'inter')

    expect(splitNames()).toEqual(['Interest', 'Taxes'])
    expect(document.querySelector('[data-part-waits]')).toBeNull()
    const edit = await keepForImport()
    expect(edit.waiting).toBeUndefined()
    expect(edit.input.categories.map((c) => [c.category_id, c.amount__to.value])).toEqual([
      [h.ids.interest, 31],
      [h.ids.taxes, -1],
    ])
    await h.store.keep(ref, edit, NO_ALSO)
    expect(h.lineOf(ref).missing).toEqual([])
    expect(h.store.answers.tax).toBeNull()
    await h.store.saveNow(ref, null, NO_ALSO)
    const written = await rowsNow()
    expect(written.map(partsOf)).toEqual([
      [
        [h.ids.interest, 31],
        [h.ids.taxes, -1],
      ],
    ])
    expect(written[0]!.categories.map((c) => c.category_id)).not.toContain(FEE_STAND_IN.tax)
  })

  it("STAGE-04.16 TXN-06.17 a category created in the waiting tax part's picker is made with the line, and the part goes in with it", async () => {
    await taxQuestionOpen()
    const ref = await dropAnswered(interest)
    await openDialog(ref)
    const waits = 'Fee on interest (tax withheld), no category yet'
    expect(pickerOf(waits)).not.toBeNull()

    // Nothing is called so: Enter takes "Create “Withholding tax”".
    await pickFor(waits, 'Withholding tax')
    await pickFor('No category', 'inter')

    expect(splitNames()).toEqual(['Interest', 'Withholding tax'])
    const edit = await keepForImport()
    expect(edit.waiting).toBeUndefined()
    const made = edit.newTags.find((t) => t.input.name === 'Withholding tax')!
    expect(made.input.kind).toBe('category')
    expect(edit.input.categories.map((c) => [c.category_id, c.amount__to.value])).toEqual([
      [h.ids.interest, 31],
      [made.id, -1],
    ])
    await h.store.keep(ref, edit, NO_ALSO)
    expect(h.lineOf(ref).missing).toEqual([])
    await h.store.saveNow(ref, null, NO_ALSO)
    const tax = (await held.tags!.list()).find((t) => t.name === 'Withholding tax')!
    expect(tax.kind).toBe('category')
    const written = await rowsNow()
    expect(written.map(partsOf)).toEqual([
      [
        [h.ids.interest, 31],
        [tax.id, -1],
      ],
    ])
    expect(written[0]!.categories.map((c) => c.category_id)).not.toContain(FEE_STAND_IN.tax)
  })

  it('TXN-06.16 TXN-06.17 a withdrawal\'s "No category" part takes a category from its own picker and goes in with it, the fee part beside it', async () => {
    const ref = await dropAnswered(atm)
    expect(h.lineOf(ref).missing).toEqual([])
    await openDialog(ref)
    expect(splitNames()).toEqual(['No category', 'Bank fees'])
    expect(pickerOf('No category')).not.toBeNull()

    await pickFor('No category', 'cash w')

    expect(splitNames()).toEqual(['Cash withdrawal', 'Bank fees'])
    const edit = await keepForImport()
    await h.store.keep(ref, edit, NO_ALSO)
    await h.store.saveNow(ref, null, NO_ALSO)
    expect((await rowsNow()).map(partsOf)).toEqual([
      [
        [h.ids.cashWithdrawal, 10000],
        [h.ids.fees, 200],
      ],
    ])
  })
})
