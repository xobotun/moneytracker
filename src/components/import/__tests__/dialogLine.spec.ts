import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cardPayment,
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { fakePdfjs, page, row as pdfRow } from '@/import/__tests__/runFixtures'
import { compareRuns, type PdfjsLike } from '@/import/pdfText'
import type { TextRun } from '@/import/types'
import { dialogLineOf } from '@/components/import/dialogLine'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { asShortId } from '@/db/shortId'
import { localMoment } from '@/db/LocalMoment'
import { formatShortDate } from '@/format/date'
import { todayLocal } from '@/money/dates'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

const mocks = vi.hoisted(() => ({ pdfjs: null as PdfjsLike | null }))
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

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

describe('dialogLineOf', () => {
  it("builds the dialog's line from a review line", async () => {
    const m = await h.month()
    const review = h.lineOf(m.refs.lidl)
    if (review.proposal?.action !== 'create') throw new Error('no create proposal')
    const line = dialogLineOf(m.refs.lidl)!
    expect(line).toMatchObject({
      ref: m.refs.lidl,
      textLabel: 'Lidl',
      accountLabel: 'Revolut EUR',
      newMerchant: 'Lidl',
      newTags: [],
    })
    // The transaction the line would make, as the engine proposes it.
    expect(line.input).toMatchObject({
      account_id__from: h.ids.revolut,
      amount__from: review.proposal.input.amount__from,
      categories: review.proposal.input.categories,
    })
    // What each field was guessed from: the category from the earlier Lidl line.
    expect(line.hints.category).toEqual({
      text: 'from 1 earlier “Lidl” line',
      guessed: true,
      value: h.ids.groceries,
    })
    // The bank's line, as the statement gave it.
    expect(line.raw).toContain('Lidl')
    expect(line.raw).toContain('2026-11-03 18:41:07')
  })

  it('TXN-10.14 names a zone picked as "UTC+3" by its offset in the time hint, never as GMT-3', async () => {
    // A row typed an hour and a half before the line, in a zone picked as "UTC+3": the new
    // transaction takes that zone (import design §11.4).
    await h.typed(-500, '2026-11-03 17:10:00', h.ids.groceries, {
      transaction_at: localMoment('2026-11-03T19:10:00.000+03:00', 'Etc/GMT-3'),
    })
    const file = await h.drop(csv(cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34')))
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const line = dialogLineOf(`${file.id}:0`)!
    expect(line.hints.when?.value).toBe('Etc/GMT-3')
    expect(line.hints.when?.text).toMatch(/^Time in UTC\+3: /)
  })

  it('names what a merchant and a category were guessed from', async () => {
    const m = await h.month()
    // REWE.de adds to Pavel's typed Rewe row: its merchant matches by name.
    const line = dialogLineOf(m.refs.rewe)!
    expect(line.hints.merchant).toEqual({
      text: "the merchant's name matches “REWE.de”",
      guessed: true,
      value: h.ids.rewe,
    })
    expect(line.hints.category).toMatchObject({ guessed: true, value: h.ids.groceries })
  })

  it('prefers the edit kept for the line to its preview', async () => {
    const m = await h.month()
    const edit = h.editOf(h.lineOf(m.refs.lidl), h.ids.household)
    await h.store.keep(m.refs.lidl, edit, { always: false })
    const line = dialogLineOf(m.refs.lidl)!
    expect(line.input).toEqual(edit.input)
    expect(line.input.categories[0]!.category_id).toBe(h.ids.household)
  })

  it('carries the grouping the dialog opens on, for every press in it (m1)', async () => {
    const m = await h.month()
    expect(dialogLineOf(m.refs.lidl)!.madeOn).toEqual({
      ref: m.refs.lidl,
      group: { combine: null, refs: [m.refs.lidl] },
      refs: [m.refs.lidl],
    })
    await h.store.combine([m.refs.lidl, m.refs.nahkauf])
    // Opened on the group from its other line: made on the group's first line, for both lines.
    const both = [m.refs.lidl, m.refs.nahkauf]
    const opened = dialogLineOf(m.refs.nahkauf)!.madeOn!
    expect(opened.ref).toBe(m.refs.lidl)
    expect(opened.refs).toEqual(both)
    expect([...opened.group.refs].sort()).toEqual([...both].sort())
    expect(opened.group.combine).toBe(m.refs.lidl)
  })

  it('takes no new tags from an edit kept for other lines than its own (R5)', async () => {
    const m = await h.month()
    const review = h.lineOf(m.refs.lidl)
    expect(review.refs).toEqual([m.refs.lidl])
    if (review.proposal?.action !== 'create') throw new Error('no create proposal')
    const hobby = asShortId('newHobby0001')
    const newTags = [{ id: hobby, input: { kind: 'category' as const, name: 'Hobbies' } }]
    const edit = {
      ...h.editOf(review, hobby),
      newTags,
    }
    const keptFor = async (refs: string[]) => {
      await held.staging!.setChoices([{ ref: m.refs.lidl, choice: { edit, edit_refs: refs } }])
      await h.store.load()
      return dialogLineOf(m.refs.lidl)!
    }
    // Made with another line too: the line opens as the review proposes it, with no tags of the edit.
    const stale = await keptFor([m.refs.lidl, m.refs.nahkauf])
    expect(stale.newTags).toEqual([])
    expect(stale.input).toEqual(review.proposal.input)
    // Made for the line alone: its edit and its new tags.
    const own = await keptFor([m.refs.lidl])
    expect(own.newTags).toEqual(newTags)
    expect(own.input).toEqual(edit.input)
  })

  it('STAGE-04.19 offers the merchants another line makes (its kept edit) and the ones the import staged, not its own twice', async () => {
    const m = await h.month()
    const review = h.lineOf(m.refs.lidl)
    const flix = asShortId('newMerchFlix')
    const flixInput = { kind: 'merchant' as const, name: 'Flix Se' }
    const edit = {
      ...h.editOf(review, h.ids.groceries),
      newTags: [{ id: flix, input: flixInput }],
    }
    await h.store.keep(m.refs.lidl, edit, { always: false })
    // Another line is offered the merchant the first line's edit makes.
    const other = dialogLineOf(m.refs.nahkauf)!
    expect(other.offeredTags).toEqual([{ id: flix, kind: 'merchant', name: 'Flix Se' }])
    // The line that makes it holds it as its own, not offered again.
    expect(dialogLineOf(m.refs.lidl)!.offeredTags).toEqual([])
    // Two lines that each typed the same name make one offer for a third line.
    const flix2 = asShortId('newMerchFli2')
    await h.store.keep(
      m.refs.nahkauf,
      { ...h.editOf(h.lineOf(m.refs.nahkauf), h.ids.groceries), newTags: [{ id: flix2, input: { ...flixInput, name: ' flix se ' } }] },
      { always: false },
    )
    const third = h.store.staged.map((l) => l.ref).find((r) => r !== m.refs.lidl && r !== m.refs.nahkauf)
    expect(third).toBeDefined()
    expect(dialogLineOf(third!)!.offeredTags!.map((t) => t.name)).toHaveLength(1)
    // A merchant the import staged is offered too, to a line that does not use it.
    for (const t of h.store.newTags.filter((t) => t.kind === 'merchant')) {
      expect(other.stagedTags.some((s) => s.id === t.id)).toBe(true)
    }
  })

  it('a field with nothing found has no guess, and its hint names none', async () => {
    const m = await h.month()
    // nahkauf: known nowhere, so its category waits.
    const line = dialogLineOf(m.refs.nahkauf)!
    expect(line.hints.category?.guessed).toBe(false)
    expect(line.hints.category?.value).toBeNull()
    expect(line.hints.merchant).toBeUndefined()
  })

  it('STAGE-08.19 a line with no category opens with a part with no category, and no tag staged for it', async () => {
    const m = await h.month()
    const line = dialogLineOf(m.refs.nahkauf)!
    expect(line.input.categories.map((c) => c.category_id)).toEqual([null])
    expect(line.stagedTags).toEqual([])
    expect(line.newTags).toEqual([])
    expect(line.hints.category).toMatchObject({ guessed: false, value: null })
  })

  it('reads the pair of a move between own accounts as one line, with both bank lines', async () => {
    const m = await h.month()
    const line = dialogLineOf(m.refs.pocketOut)!
    expect(line.raw.split('\n')).toHaveLength(2)
    expect(dialogLineOf(m.refs.pocketIn)!.ref).toBe(line.ref)
  })

  it('STAGE-04.17 a pair across files lists its sources by side, money out first, each with its part and own crop', async () => {
    const m = await h.month()
    const out = dialogLineOf(m.refs.pocketOut)!
    // One staged file: the raw lines alone, no sources.
    expect(out.sources).toBeNull()
    await h.drop(csv(cardPayment('Aldi', '2026-11-04 18:41:07', '-5.00')), 'second-invented.csv')
    // Give the money-in leg a PDF area, as a PDF line of the same move would carry.
    const area = { page: 2, top: 500, bottom: 480 }
    const inLeg = h.store.staged.find((l) => l.ref === m.refs.pocketIn)!
    inLeg.line.pdf = {
      purchase: null,
      rate: null,
      to: null,
      city: null,
      card: null,
      reference: null,
      iban: null,
      fee: null,
      area,
    }
    const line = dialogLineOf(m.refs.pocketOut)!
    expect(line.sources!.map((s) => s.side)).toEqual(['out', 'in'])
    expect(line.sources![0]!.part).toBe('Current')
    expect(line.sources![1]!.part).toMatch(/"Rainy day"$/)
    expect(line.sources![0]!.crop).toBeNull()
    expect(line.sources![1]!.crop).toEqual({ fileId: inLeg.file_id, area })
  })

  it('opens a line the review blocks, as the transaction it would write alone', async () => {
    const m = await h.month()
    // Uber waits on a choice between two rows: its own transaction is still the line's to edit.
    const uber = dialogLineOf(m.refs.uber)!
    expect(uber.input).toMatchObject({ account_id__from: h.ids.revolut })
    expect(uber.accountLabel).toBe('Revolut EUR')
  })

  it('gives nothing for a line none holds', async () => {
    await h.month()
    expect(dialogLineOf('gone:0')).toBeNull()
  })

  it('MATCH-14.15 a category followed from a choice names that line in its hint, and comes with the tag the choice makes', async () => {
    const file = await h.drop(
      csv(
        cardPayment('Kiosk', '2026-11-03 12:00:00', '-3.00'),
        cardPayment('Kiosk', '2026-11-04 12:00:00', '-4.00'),
      ),
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const [first, second] = [`${file.id}:0`, `${file.id}:1`]
    const snacks = asShortId('catSnacks001')
    const newTags = [{ id: snacks, input: { kind: 'category' as const, name: 'Snacks' } }]
    await h.store.keep(first, { ...h.editOf(h.lineOf(first), snacks), newTags }, { always: false })
    const line = dialogLineOf(second)!
    expect(line.hints.category).toEqual({
      text: `from your choice on the “Kiosk” line of ${formatShortDate('2026-11-03', todayLocal())}`,
      guessed: true,
      value: snacks,
    })
    // The category the choice makes is the dialog's to name and keep with this line's edit too.
    expect(line.newTags).toEqual(newTags)
  })

  it('STAGE-07.8 says under the amount which question above the review a line waits for, also once its category is set', async () => {
    const rule = h.store.rules.find((r) => r.pattern.type === 'tax')!
    await h.store.removeRule(rule.id)
    const interest = (day: string) =>
      row({
        Type: 'Interest',
        Description: `Net interest paid to 'Trip fund' for Nov ${day}, 2026`,
        'Started Date': `2026-11-0${day} 03:10:00`,
        'Completed Date': `2026-11-0${day} 03:10:00`,
        Amount: '0.31',
        Fee: '0.01',
      })
    const file = await h.drop(csv(interest('2'), interest('3')))
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const [first, second] = [`${file.id}:0`, `${file.id}:1`]
    const waits =
      'Waits for the question above the review: “Which category does the fee on interest (tax withheld) go to?” One answer there frees every line that waits for it.'
    expect(h.lineOf(second).missing).toEqual(['category', 'tax_category'])
    expect(dialogLineOf(second)!.hints.amount).toEqual({ text: waits, guessed: false, value: null })
    // Following the category kept on the other line, it still waits, and says for what.
    await h.store.keep(first, h.editOf(h.lineOf(first), h.ids.interest), { always: false })
    expect(h.lineOf(second).missing).toEqual(['tax_category'])
    expect(dialogLineOf(second)!.hints.amount).toEqual({ text: waits, guessed: false, value: null })
  })

  it('STAGE-07.11 sends a waiting line opened from the result page back to the review, where its question is', async () => {
    const rule = h.store.rules.find((r) => r.pattern.type === 'tax')!
    await h.store.removeRule(rule.id)
    const file = await h.drop(
      csv(
        row({
          Type: 'Interest',
          Description: "Net interest paid to 'Trip fund' for Nov 2, 2026",
          'Started Date': '2026-11-02 03:10:00',
          'Completed Date': '2026-11-02 03:10:00',
          Amount: '0.31',
          Fee: '0.01',
        }),
      ),
    )
    await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
    const ref = `${file.id}:0`
    const asked = '“Which category does the fee on interest (tax withheld) go to?”'
    const fromResult = dialogLineOf(ref, 'result')!.hints.amount!.text
    expect(fromResult).toBe(
      `Waits for a question asked in the review, not on this page: ${asked} Go back to the review to answer it; one answer there frees every line that waits for it.`,
    )
    expect(fromResult).not.toContain('above the review')
    expect(dialogLineOf(ref)!.hints.amount!.text).toContain(
      'Waits for the question above the review',
    )
  })

  it("says what a line lacks while its account is not answered (an ATM line's cash account too)", async () => {
    await h.drop(
      csv(
        row({
          Type: 'ATM',
          Description: 'Cash at Main St',
          'Started Date': '2026-11-02 09:00:00',
          'Completed Date': '2026-11-02 09:00:00',
          Amount: '-100.00',
        }),
      ),
      'atm.csv',
    )
    const staged = h.store.staged.find((l) => l.line.text === 'Cash at Main St')!
    const review = h.lineOf(staged.ref)
    expect(review.missing).toContain('account')
    const line = dialogLineOf(staged.ref)!
    // The dialog opens it, and the amount says in the review's words what is missing.
    expect(line.hints.amount).toEqual({ text: review.why, guessed: false, value: null })
  })

  it("STAGE-07.8 names the cash question in the PDF line's currency for a foreign ATM line whose CSV and PDF are both staged", async () => {
    const rule = h.store.rules.find((r) => r.pattern.type === 'cash')!
    await h.store.removeRule(rule.id)
    const csvFile = await h.drop(
      csv(
        row({
          Type: 'ATM',
          Description: 'Cash withdrawal at Some Bank Atm',
          'Started Date': '2026-01-03 09:00:00',
          'Completed Date': '2026-01-03 09:00:00',
          Amount: '-20.00',
          Fee: '0.00',
          Balance: '100.00',
        }),
      ),
      'atm.csv',
    )
    await h.store.answerPart(csvFile.id, CURRENT_PART, { account_id: h.ids.revolut })
    const rate = 'Revolut Rate €1.00 = 400.00 AMD (ECB rate* €1.00 = 402.00 AMD)'
    const sub = ['To: Some Bank Atm, Gyumri, ARM', rate, 'Card: ******1234']
    const at = (n: number, text: string, x: number, y: number, size: number): TextRun => ({
      page: n,
      x,
      y,
      size,
      width: text.length * size * 0.5,
      text,
    })
    const base = [
      ...page(1, [
        pdfRow('Jan 3, 2026', 'Cash withdrawal at Some Bank Atm', {
          out: '€20.00',
          balance: '€100.00',
          sub,
        }),
      ]),
      at(1, 'Revolut Bank UAB', 365, 760, 8),
      at(1, 'Account transactions from January 1, 2026 to January 31, 2026', 40, 725, 12),
    ]
    const beside = base.find((r) => r.text === rate)!
    const moneyOutX = base.find((r) => r.text === '€20.00')!.x
    mocks.pdfjs = fakePdfjs([
      [...base, at(1, '8,000.00 AMD', moneyOutX, beside.y, 7)].sort(compareRuns),
    ])
    h.tick()
    await h.store.addFiles([
      new File([new TextEncoder().encode('%PDF-1.7\nstatement')], 'statement.pdf', {
        type: 'application/pdf',
      }),
    ])
    const pdf = h.store.files.find((f) => f.name === 'statement.pdf')!
    h.tick()
    await h.store.answerPart(pdf.id, 'revolut-pdf|Current|EUR|', { account_id: h.ids.revolut })
    const csvRef = `${csvFile.id}:0`
    expect(h.store.prompts).toEqual([{ kind: 'cash', currency: 'AMD' }])
    const hint = dialogLineOf(csvRef)!.hints.amount
    expect(hint?.text).toContain('Which cash account do ATM withdrawals in AMD go to?')
  })

  it("gives a PDF line's staged file and area for the crop, and none for a CSV line", async () => {
    const m = await h.month()
    expect(dialogLineOf(m.refs.lidl)!.crop).toBeNull()

    const run = (value: string, x: number, y: number, size: number): TextRun => ({
      page: 1,
      x,
      y,
      size,
      width: value.length * size * 0.5,
      text: value,
    })
    mocks.pdfjs = fakePdfjs([
      [
        ...page(1, [pdfRow('Jan 5, 2026', 'Kiosk', { out: '€2.50', balance: '€100.00', sub: [] })]),
        run('Revolut Bank UAB', 365, 760, 8),
        run('Account transactions from January 1, 2026 to January 31, 2026', 40, 725, 12),
      ].sort(compareRuns),
    ])
    h.tick()
    await h.store.addFiles([
      new File([new TextEncoder().encode('%PDF-1.7\nstatement')], 'statement.pdf', {
        type: 'application/pdf',
      }),
    ])
    const pdf = h.store.files.find((f) => f.name === 'statement.pdf')!
    h.tick()
    await h.store.answerPart(pdf.id, 'revolut-pdf|Current|EUR|', { account_id: h.ids.revolut })
    const crop = dialogLineOf(`${pdf.id}:0`)!.crop
    expect(crop?.fileId).toBe(pdf.id)
    expect(crop?.area.page).toBe(1)
    expect(crop!.area.top).toBeGreaterThan(crop!.area.bottom)
  })
})
